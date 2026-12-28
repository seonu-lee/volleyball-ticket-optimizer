// 좌석 및 재고: 배치도 드래그 또는 텍스트로 좌석 등록/삭제(최초 보유 / 추가발권), 사용 불가 지정
import { useState } from 'react';
import type { Ctx } from './ctx';
import { parseSeatText } from '../engine/parser';
import { SeatMap, LEGEND } from './SeatMap';
import { ownerMap } from '../data/selectors';
import type { Ticket } from '../data/types';

export function SeatsTab(c: Ctx) {
  const { data, venue } = c;
  const [text, setText] = useState('');
  const [target, setTarget] = useState<string>('INITIAL'); // INITIAL 또는 추가발권 id
  const existing = new Set(data.tickets.map((t) => `${t.section}-${t.row_no}-${t.seat_no}`));
  const parsed = text.trim() ? parseSeatText(text, venue, existing) : null;
  const openIssues = data.extraIssues;
  const [painting, setPainting] = useState(data.tickets.length === 0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const byKey = new Map(data.tickets.map((t) => [`${t.section}-${t.row_no}-${t.seat_no}`, t]));
  const toAdd = [...sel].filter((k) => !byKey.has(k));
  const toDel = [...sel].filter((k) => byKey.has(k));
  const onPaint = (k: string, add: boolean) =>
    setSel((prev) => {
      const n = new Set(prev);
      if (add) n.add(k);
      else n.delete(k);
      return n;
    });
  const applyPaint = () =>
    c.run(async () => {
      if (toAdd.length) {
        const seats = toAdd.map((k) => {
          const [section, row, num] = k.split('-');
          return { section, row: Number(row), num: Number(num) };
        });
        if (target === 'INITIAL') await c.repo.addTickets(data.match.id, seats, 'INITIAL');
        else await c.repo.receiveExtra(data.match.id, target, seats);
      }
      if (toDel.length) await c.repo.removeTickets(data.match.id, toDel.map((k) => byKey.get(k)!.id));
      setSel(new Set());
    }, [toAdd.length && `${toAdd.length}석 등록`, toDel.length && `${toDel.length}석 삭제`].filter(Boolean).join(', ') + ' 완료');

  const register = () =>
    c.run(async () => {
      if (!parsed) return;
      if (target === 'INITIAL') await c.repo.addTickets(data.match.id, parsed.seats, 'INITIAL');
      else await c.repo.receiveExtra(data.match.id, target, parsed.seats);
      setText('');
    }, `${parsed?.seats.length ?? 0}석을 등록했습니다`);

  const onSeat = (t: Ticket) => {
    if (t.status === 'AVAILABLE') c.run(() => c.repo.setTicketStatus(data.match.id, [t.id], 'BLOCKED'), `${t.section} ${t.row_no}열 ${t.seat_no}번 사용 불가 처리`);
    else if (t.status === 'BLOCKED' || t.status === 'HELD') c.run(() => c.repo.setTicketStatus(data.match.id, [t.id], 'AVAILABLE'), `${t.section} ${t.row_no}열 ${t.seat_no}번 배부 가능 처리`);
    else c.toast('배부 완료 좌석은 배부 탭의 배부 취소로만 변경할 수 있습니다');
  };

  return (
    <div>
      <div className="card list">
        <h3 style={{ margin: 0 }}>등록할 티켓 종류</h3>
        <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="등록 구분">
          <option value="INITIAL">최초 보유 티켓</option>
          {openIssues.map((e, i) => (
            <option key={e.id} value={e.id}>
              추가발권 #{i + 1} (요청 {e.requested_qty}장, 받음 {e.received_qty}장)
            </option>
          ))}
        </select>
        <div className="seg" role="group" aria-label="입력 방식">
          <button aria-pressed={painting} onClick={() => setPainting(true)}>배치도에서 선택</button>
          <button aria-pressed={!painting} onClick={() => { setPainting(false); setSel(new Set()); }}>텍스트 입력</button>
        </div>
      </div>

      {painting && (
        <div className="card list">
          <p className="small mute" style={{ margin: 0 }}>
            빈 좌석을 누르거나 손가락으로 쓸면 등록할 좌석으로 선택됩니다. 등록된 좌석을 쓸면 삭제할 좌석으로 선택됩니다. 선택된 칸에서 시작하면 선택이 해제됩니다.
          </p>
          <div className="legend">
            <span><i style={{ background: 'var(--ok)' }} />등록 예정</span>
            <span><i style={{ outline: '2px solid var(--acc)', background: 'transparent' }} />삭제 예정</span>
            <span><i style={{ background: 'var(--s-av)' }} />등록된 좌석</span>
          </div>
          <SeatMap
            venue={venue}
            tickets={data.tickets}
            paint={{ selected: sel, onPaint, canSelect: (_k, t) => !t || t.status === 'AVAILABLE' || t.status === 'BLOCKED' }}
          />
          <div className="row">
            <button onClick={() => setSel(new Set())} disabled={!sel.size}>선택 해제</button>
            <button className="primary" onClick={applyPaint} disabled={!sel.size}>
              {toAdd.length ? `${toAdd.length}석 등록` : ''}{toAdd.length && toDel.length ? ' / ' : ''}{toDel.length ? `${toDel.length}석 삭제` : ''}{!sel.size ? '좌석을 선택하세요' : ''}
            </button>
          </div>
          <p className="small mute" style={{ margin: 0 }}>현재 등록 {data.tickets.length}석</p>
        </div>
      )}

      {!painting && (
      <div className="card list">
        <p className="small mute" style={{ margin: 0 }}>
          한 줄에 한 열씩 입력합니다. 예: <code>C1 5열 1-15</code> / <code>S01 3열 1-4, 9~12</code> / <code>C1구역 8열 2번</code>
        </p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={'C1 5열 1-15\nC1 6열 1-17\nS01 3열 1-10'} />
        {parsed && (
          <div className="small">
            <b className="okc">{parsed.seats.length}석 인식</b>
            {parsed.errors.map((e, i) => (
              <div key={i} className="err">{e.line}줄: {e.message}</div>
            ))}
            {parsed.warnings.map((e, i) => (
              <div key={i} className="mute">{e.line}줄: {e.message}</div>
            ))}
          </div>
        )}
        <button className="primary big" disabled={!parsed || !parsed.seats.length || parsed.errors.length > 0} onClick={register}>
          {parsed?.errors.length ? '오류 수정 후 등록 가능' : `${parsed?.seats.length ?? 0}석 등록`}
        </button>
        {target === 'INITIAL' && openIssues.length === 0 && (
          <p className="small mute" style={{ margin: 0 }}>추가발권 좌석은 현황 탭 또는 배부 중 부족 알림에서 요청을 기록한 뒤, 위 목록에서 해당 추가발권을 선택해 등록합니다.</p>
        )}
      </div>
      )}
      {!painting && (
      <div className="card">
        <h2>배치도</h2>
        <p className="small mute">배부 가능 좌석을 누르면 사용 불가로, 다시 누르면 배부 가능으로 변경됩니다.</p>
        {LEGEND}
        <SeatMap venue={venue} tickets={data.tickets} owners={ownerMap(data)} onSeat={onSeat} />
      </div>
      )}
    </div>
  );
}
