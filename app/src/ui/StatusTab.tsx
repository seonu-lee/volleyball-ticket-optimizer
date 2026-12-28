// 현황: 재고, 추가발권, 경기 마감(2세트 종료 회수), 엑셀(CSV) 내보내기
import { useState } from 'react';
import type { Ctx } from './ctx';
import { fmtGroups, nameOf } from './ctx';
import { inventory, ownerMap, seatsOfRequest } from '../data/selectors';
import { COND, progress } from './Distribute';
import { formatSeats } from '../engine/parser';
import type { TicketStatus } from '../data/types';

/** 엑셀에서 읽기 쉬운 로컬 시각 2026-12-18 18:05:12 */
const localTime = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const TICKET_STATUS: Record<TicketStatus, string> = {
  AVAILABLE: '배부 가능',
  HELD: '임시 확보',
  ALLOCATED: '배부 완료',
  BLOCKED: '사용 불가',
  RETURNED: '회수',
};

function download(name: string, rows: (string | number | null)[][]) {
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function StatusTab(c: Ctx) {
  const { data } = c;
  const inv = inventory(data);
  const [phys, setPhys] = useState('');
  const closed = data.match.status === 'CLOSED';
  const tag = `${data.match.match_date}_${data.match.opponent}`;

  const cards: [string, number, boolean?][] = [
    ['최초 보유', inv.initial],
    ['추가 확보', inv.extra],
    ['전체 보유', inv.total],
    ['배부 완료', inv.allocated],
    ['배부 가능', inv.available],
    ['임시 확보', inv.held],
    ['사용 불가', inv.blocked],
    ['회수', inv.returned],
    ['미도착 명단 인원', inv.expectedPeople],
    ['도착 대기 인원', inv.waitingPeople],
    ['확정 부족', inv.confirmedShortage, inv.confirmedShortage > 0],
    ['예상 부족', inv.expectedShortage, inv.expectedShortage > 0],
  ];

  const exportTickets = () => {
    const own = ownerMap(data);
    download(`티켓_${tag}.csv`, [
      ['구역', '열', '번호', '출처', '상태', '받은 사람'],
      ...data.tickets.map((t) => [t.section, t.row_no, t.seat_no, t.source === 'INITIAL' ? '최초' : '추가발권', TICKET_STATUS[t.status] ?? t.status, own.get(t.id) ?? '']),
    ]);
  };
  const exportRequests = () =>
    download(`요청_${tag}.csv`, [
      ['이름', '직책', '경로', '명단 응원석', '명단 구성', '추가 요청 응원', '실제 구성', '일행끼리 자리', '받은 좌석 수', '받은 좌석', '가족석 요청', '추가 요청 가족', '가족석 입장', '상태', '도착 시각', '비고'],
      ...data.requests.map((r) => {
        const p = nameOf(data, r.personnel_id);
        const seats = seatsOfRequest(data, r.id);
        const groups = r.actual_groups ?? r.expected_groups;
        const famIn = data.familyEntries.filter((f) => f.request_id === r.id).reduce((a, f) => a + f.entered_count, 0);
        return [
          p?.name ?? '',
          p?.role ?? '',
          r.source === 'ROSTER' ? '명단' : r.note.includes('추가 요청') ? '추가 요청' : '현장',
          r.cheer_requested,
          fmtGroups(r.expected_groups),
          r.extra_cheer ?? 0,
          fmtGroups(r.actual_groups),
          groups.length > 1 ? COND.find((x) => x.v === r.condition)?.label ?? r.condition : '',
          seats.length,
          formatSeats(seats.map((t) => ({ section: t.section, row: t.row_no, num: t.seat_no }))).replace(/\n/g, ' / '),
          r.family_requested,
          r.extra_family ?? 0,
          famIn,
          progress(data, r).chips.map((x) => x.label).join(' / '),
          r.arrived_at ? localTime(r.arrived_at) : '',
          r.note,
        ];
      }),
    ]);

  return (
    <div>
      <div className="card">
        <h2>재고 현황</h2>
        <div className="strip" style={{ gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
          {cards.map(([k, v, alert]) => (
            <div key={k} className={alert ? 'alert' : ''}><b>{v}</b><small>{k}</small></div>
          ))}
        </div>
        <p className="small mute">확정 부족: 도착했으나 좌석을 받지 못한 인원 − 배부 가능 좌석. 예상 부족: 명단의 미도착 인원이 모두 온다고 가정한 값.</p>
      </div>

      <div className="card">
        <h2>추가발권</h2>
        {data.extraIssues.length === 0 && <p className="mute small">요청 기록 없음</p>}
        {data.extraIssues.map((e, i) => (
          <div key={e.id} className="small" style={{ borderBottom: '1px solid var(--line)', padding: '6px 0' }}>
            #{i + 1} 요청 {e.requested_qty}장 ({e.requested_blocks}연석) / {e.reason === 'DEMAND' ? '수요 초과' : '파편화'} / 받음 {e.received_qty}장
          </div>
        ))}
        {!closed && (
          <ExtraForm c={c} />
        )}
        <p className="small mute">받은 좌석은 좌석 탭에서 해당 추가발권을 선택해 등록하면 바로 추천 대상에 포함됩니다.</p>
      </div>

      <div className="card list">
        <h2>경기 마감 (2세트 종료 회수)</h2>
        {closed ? (
          <>
          <p>
            마감 완료. 실물 잔여 {data.inventoryCount?.physical_remaining} / 시스템 잔여 {data.inventoryCount?.system_remaining}
            {data.inventoryCount && data.inventoryCount.physical_remaining !== data.inventoryCount.system_remaining ? <b className="err"> (불일치)</b> : <b className="okc"> (일치)</b>}
            {inv.waitingLeft > 0 && <><br /><span className="err small">도착 처리했지만 좌석을 받지 못한 인원 {inv.waitingLeft}명이 있습니다. 실제로 배부했다면 마감을 취소하고 배부를 기록하세요.</span></>}
          </p>
          <button onClick={() => { if (confirm('마감을 취소할까요? 회수한 티켓은 배부 가능으로, 미방문 처리는 미배부로 돌아갑니다. 다시 마감하면 실물 잔여를 새로 입력합니다.')) c.run(() => c.repo.reopenMatch(data.match.id), '마감을 취소했습니다'); }}>
            마감 취소
          </button>
          </>
        ) : (
          <>
            <p className="small mute" style={{ margin: 0 }}>
              남은 실물 티켓 수를 입력하세요. 시스템 잔여({inv.available + inv.held}장)와 비교해 재고 정확도를 기록하고, 남은 티켓은 회수, 미도착 요청은 미방문으로 처리합니다.
            </p>
            <input inputMode="numeric" placeholder="실물 잔여 장수" value={phys} onChange={(e) => setPhys(e.target.value)} />
            <button className="danger big" disabled={phys === ''} onClick={() => c.run(() => c.repo.closeMatch(data.match.id, Number(phys)), '경기를 마감했습니다')}>
              마감하고 남은 티켓 회수
            </button>
          </>
        )}
      </div>

      <div className="card list">
        <h2>엑셀(CSV) 내보내기</h2>
        <div className="row">
          <button onClick={exportTickets}>티켓별</button>
          <button onClick={exportRequests}>요청별</button>
        </div>
        <p className="small mute" style={{ margin: 0 }}>저장소: {c.repo.kind === 'supabase' ? '클라우드 DB (Supabase)' : '이 폰 브라우저 (임시)'}</p>
      </div>
    </div>
  );
}

function ExtraForm({ c }: { c: Ctx }) {
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState<'DEMAND' | 'FRAGMENTATION'>('DEMAND');
  return (
    <div className="row" style={{ marginTop: 8 }}>
      <input inputMode="numeric" placeholder="요청 장수" value={qty} onChange={(e) => setQty(e.target.value)} style={{ flex: '1 1 90px' }} />
      <select value={reason} onChange={(e) => setReason(e.target.value as 'DEMAND')} style={{ flex: '1 1 110px' }}>
        <option value="DEMAND">수요 초과</option>
        <option value="FRAGMENTATION">파편화</option>
      </select>
      <button disabled={!Number(qty)} onClick={() => c.run(async () => { await c.repo.addExtraIssue(c.data.match.id, Number(qty), qty, reason); setQty(''); }, '추가발권 요청을 기록했습니다')}>
        기록
      </button>
    </div>
  );
}
