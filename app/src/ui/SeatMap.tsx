import { useRef, useState } from 'react';
import type { Venue } from '../engine/venue';
import type { Ticket } from '../data/types';

interface Props {
  venue: Venue;
  tickets: Ticket[];
  highlight?: Set<string>; // "C1-5-3"
  owners?: Map<string, string>;
  onSeat?: (t: Ticket) => void;
  sections?: string[];
  /** 드래그 선택 모드: 누른 칸의 상태에 따라 선택/해제를 이어서 칠한다 */
  paint?: { selected: Set<string>; onPaint: (key: string, add: boolean) => void; canSelect: (key: string, t?: Ticket) => boolean };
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

export function SeatMap({ venue, tickets, highlight, owners, onSeat, sections, paint }: Props) {
  const byKey = new Map(tickets.map((t) => [`${t.section}-${t.row_no}-${t.seat_no}`, t]));
  const drag = useRef<{ add: boolean } | null>(null);
  const keyAt = (x: number, y: number) => (document.elementFromPoint(x, y) as HTMLElement | null)?.dataset?.k;
  const touch = (k: string | undefined) => {
    if (!paint || !drag.current || !k) return;
    if (!paint.canSelect(k, byKey.get(k))) return;
    if (paint.selected.has(k) !== drag.current.add) paint.onPaint(k, drag.current.add);
  };
  const handlers = paint
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          const k = keyAt(e.clientX, e.clientY);
          if (!k || !paint.canSelect(k, byKey.get(k))) return;
          e.preventDefault();
          drag.current = { add: !paint.selected.has(k) };
          touch(k);
        },
        onPointerMove: (e: React.PointerEvent) => drag.current && touch(keyAt(e.clientX, e.clientY)),
        onPointerUp: () => (drag.current = null),
        onPointerLeave: () => (drag.current = null),
        onPointerCancel: () => (drag.current = null),
      }
    : {};
  const [cur, setCur] = useState<string | null>(null);
  const label = (k: string) => { const [a, r, n] = k.split('-'); return `${a} ${r}열 ${n}번`; };
  const secs = venue.sections.filter((s) => !sections || sections.includes(s.id));
  return (
    <div className={`map ${paint ? 'painting' : ''}`} {...handlers}
      onPointerMoveCapture={(e) => { const k = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-k]')?.dataset.k; if (k) setCur(k); }}
      onPointerDownCapture={(e) => { const k = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-k]')?.dataset.k; if (k) setCur(k); }}>
      {cur && <div className="maptip">{label(cur)}</div>}
      {secs.map((sec) => {
        const rows = venue.rows.filter((r) => r.section === sec.id);
        const max = Math.max(...rows.map((r) => r.seats));
        return (
          <div className="sec" key={sec.id}>
            <h3>{sec.id} <span className="small mute" style={{ fontWeight: 400 }}>← 큰 번호 / 오른쪽 끝이 1번 →</span></h3>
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
                    data-k={k}
                    className={`seat ${t ? t.status : ''} ${highlight?.has(k) ? 'hl' : ''} ${paint?.selected.has(k) ? (t ? 'del' : 'add') : ''}`}
                    title={`${sec.id} ${r.row}열 ${n}번${t ? ` / ${t.status}` : ' / 보유 안 함'}${owner ? ` / ${owner}` : ''}`}
                    aria-label={`${sec.id} ${r.row}열 ${n}번`}
                    onClick={() => !paint && t && onSeat?.(t)}
                    disabled={paint ? !paint.canSelect(k, t) : !t || !onSeat}
                  >
                    {/* 위치를 알 수 있게 1번과 5의 배수 번호를 칸 안에 표시 (DL-046) */}
                    {(n === 1 || n % 5 === 0) && <span className="num">{n}</span>}
                  </button>,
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
