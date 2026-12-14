import type { Venue } from '../engine/venue';
import type { Ticket } from '../data/types';

interface Props {
  venue: Venue;
  tickets: Ticket[];
  highlight?: Set<string>; // "C1-5-3"
  owners?: Map<string, string>;
  onSeat?: (t: Ticket) => void;
  sections?: string[];
}

export const LEGEND = (
  <div className="legend">
    <span><i style={{ background: 'var(--s-av)' }} />배부 가능</span>
    <span><i style={{ background: 'var(--s-held)' }} />임시 확보</span>
    <span><i style={{ background: 'var(--s-alloc)' }} />배부 완료</span>
    <span><i style={{ background: 'var(--s-block)' }} />사용 불가</span>
    <span><i style={{ background: 'var(--s-none)' }} />보유 안 함</span>
  </div>
);

export function SeatMap({ venue, tickets, highlight, owners, onSeat, sections }: Props) {
  const byKey = new Map(tickets.map((t) => [`${t.section}-${t.row_no}-${t.seat_no}`, t]));
  const secs = venue.sections.filter((s) => !sections || sections.includes(s.id));
  return (
    <div className="map">
      {secs.map((sec) => {
        const rows = venue.rows.filter((r) => r.section === sec.id);
        const max = Math.max(...rows.map((r) => r.seats));
        return (
          <div className="sec" key={sec.id}>
            <h3>{sec.id}</h3>
            {rows.map((r) => {
              const pad = max - r.seats;
              const cells = [];
              // 번호는 오른쪽 끝이 1번 → 왼쪽부터 seats..1 순서로 그린다
              for (let n = r.seats; n >= 1; n--) {
                const k = `${sec.id}-${r.row}-${n}`;
                const t = byKey.get(k);
                const owner = t && owners?.get(t.id);
                cells.push(
                  <button
                    key={k}
                    className={`seat ${t ? t.status : ''} ${highlight?.has(k) ? 'hl' : ''}`}
                    title={`${sec.id} ${r.row}열 ${n}번${t ? ` / ${t.status}` : ' / 보유 안 함'}${owner ? ` / ${owner}` : ''}`}
                    aria-label={`${sec.id} ${r.row}열 ${n}번`}
                    onClick={() => t && onSeat?.(t)}
                    disabled={!t || !onSeat}
                  />,
                );
              }
              return (
                <div className="mrow" key={r.row}>
                  <span className="lab">{r.row}</span>
                  <div className="seats" style={{ marginLeft: sec.align === 'R' ? `calc(${pad} * (var(--cell) + 2px))` : 0 }}>{cells}</div>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
