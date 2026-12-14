// 좌석 및 재고: 텍스트로 좌석 일괄 등록(최초 보유 / 추가발권), 배치도에서 사용 불가 지정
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
        <h2>좌석 등록</h2>
        <p className="small mute" style={{ margin: 0 }}>
          한 줄에 한 열씩 입력합니다. 예: <code>C1 5열 1-15</code> / <code>S01 3열 1-4, 9~12</code> / <code>C1구역 8열 2번</code>
        </p>
        <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="등록 구분">
          <option value="INITIAL">최초 보유 티켓</option>
          {openIssues.map((e, i) => (
            <option key={e.id} value={e.id}>
              추가발권 #{i + 1} (요청 {e.requested_qty}장, 받음 {e.received_qty}장)
            </option>
          ))}
        </select>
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
      <div className="card">
        <h2>배치도</h2>
        <p className="small mute">배부 가능 좌석을 누르면 사용 불가로, 다시 누르면 배부 가능으로 변경됩니다.</p>
        {LEGEND}
        <SeatMap venue={venue} tickets={data.tickets} owners={ownerMap(data)} onSeat={onSeat} />
      </div>
    </div>
  );
}
