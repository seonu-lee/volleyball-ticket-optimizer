// 블록(run): 배부 가능한 보유 티켓 중 연석으로 이어진 가장 긴 구간
import { type Venue, isAdjacentInRow, colOf } from './venue';
import type { SeatRef } from './parser';

export interface Block {
  id: string;
  section: string;
  row: number;
  start: number; // 작은 번호
  end: number; // 큰 번호
  len: number;
}

export function buildBlocks(venue: Venue, available: SeatRef[]): Block[] {
  const byRow = new Map<string, SeatRef[]>();
  for (const s of available) {
    const k = `${s.section}|${s.row}`;
    byRow.set(k, [...(byRow.get(k) ?? []), s]);
  }
  const blocks: Block[] = [];
  for (const list of byRow.values()) {
    list.sort((a, b) => a.num - b.num);
    let st = 0;
    for (let i = 1; i <= list.length; i++) {
      const prev = list[i - 1];
      const cur = list[i];
      const cont = cur && cur.num === prev.num + 1 && isAdjacentInRow(venue, prev.section, prev.row, prev.num);
      if (!cont) {
        const a = list[st];
        blocks.push({
          id: `${a.section}-${a.row}-${a.num}`,
          section: a.section,
          row: a.row,
          start: a.num,
          end: prev.num,
          len: prev.num - a.num + 1,
        });
        st = i;
      }
    }
  }
  return blocks.sort((a, b) => a.section.localeCompare(b.section) || a.row - b.row || a.start - b.start);
}

/** 블록 일부 [from..to]를 쓰고 남는 블록 */
export function cutBlock(b: Block, from: number, to: number): Block[] {
  const out: Block[] = [];
  if (from > b.start) out.push({ ...b, id: `${b.section}-${b.row}-${b.start}`, end: from - 1, len: from - b.start });
  if (to < b.end) out.push({ ...b, id: `${b.section}-${b.row}-${to + 1}`, start: to + 1, len: b.end - to });
  return out;
}

/** 두 좌석 구간 사이 거리. 같은 열은 빈 칸 수, 앞뒤 열은 열 차이 + 칸 차이, 다른 구역은 큰 값 */
export function spanDistance(
  venue: Venue,
  a: { section: string; row: number; start: number; end: number },
  b: { section: string; row: number; start: number; end: number },
): number {
  if (a.section !== b.section) return 100;
  const ca = [colOf(venue, a.section, a.row, a.start), colOf(venue, a.section, a.row, a.end)];
  const cb = [colOf(venue, b.section, b.row, b.start), colOf(venue, b.section, b.row, b.end)];
  const [aLo, aHi] = [Math.min(...ca), Math.max(...ca)];
  const [bLo, bHi] = [Math.min(...cb), Math.max(...cb)];
  const gap = Math.max(0, Math.max(aLo, bLo) - Math.min(aHi, bHi) - 1);
  if (a.row === b.row) return gap;
  return Math.abs(a.row - b.row) * 2 + gap;
}
