// 화면에서 쓰는 계산값: 재고 현황, 블록, 미도착 수요, 부족 수량
import type { MatchData, MatchRequest, Ticket } from './types';
import { buildBlocks, type Block } from '../engine/blocks';
import type { Venue } from '../engine/venue';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function availableTickets(d: MatchData): Ticket[] {
  return d.tickets.filter((t) => t.status === 'AVAILABLE');
}

export function blocksOf(venue: Venue, d: MatchData): Block[] {
  return buildBlocks(
    venue,
    availableTickets(d).map((t) => ({ section: t.section, row: t.row_no, num: t.seat_no })),
  );
}

/** 아직 안 온 일행들의 예상 구성 (명단 기준). exceptId는 지금 배부 중인 요청 */
export function pendingGroups(d: MatchData, exceptId?: string): number[] {
  const expected = d.requests
    .filter((r) => r.status === 'EXPECTED' && r.id !== exceptId)
    .flatMap((r) => (r.condition === 'C' ? [sum(r.expected_groups)] : r.expected_groups));
  // 일부만 받아 간 요청의 남은 인원도 한 일행으로 보고 자리를 남겨둔다 (DL-036)
  const rest = d.requests.filter((r) => r.id !== exceptId).map((r) => remainingCheer(d, r)).filter((n) => n > 0);
  return [...expected, ...rest];
}

/** 배부 완료 상태지만 명단 요청 수보다 적게 받은 경우 남은 인원 */
export function remainingCheer(d: MatchData, r: MatchRequest): number {
  if (r.status !== 'ALLOCATED') return 0;
  return Math.max(0, r.cheer_requested - seatsOfRequest(d, r.id).length);
}

export const peopleOf = (r: MatchRequest) => sum(r.actual_groups ?? r.expected_groups);

export interface Inventory {
  initial: number;
  extra: number;
  total: number;
  allocated: number;
  held: number;
  available: number;
  blocked: number;
  returned: number;
  expectedPeople: number; // 아직 안 온 명단 인원
  waitingPeople: number; // 도착했지만 아직 못 받은 인원
  confirmedShortage: number; // 확정 부족
  expectedShortage: number; // 예상 부족 (미도착 인원 모두 온다고 볼 때)
  extraRequested: number;
  extraReceived: number;
}

export function inventory(d: MatchData): Inventory {
  const c = (f: (t: Ticket) => boolean) => d.tickets.filter(f).length;
  const available = c((t) => t.status === 'AVAILABLE');
  const expectedPeople =
    sum(d.requests.filter((r) => r.status === 'EXPECTED').map(peopleOf)) + sum(d.requests.map((r) => remainingCheer(d, r)));
  // 도착했지만 아직 못 받은 인원 (같은 일행 추가 방문이면 이미 받은 좌석은 뺀다)
  const waitingPeople = sum(d.requests.filter((r) => r.status === 'ARRIVED').map((r) => Math.max(0, peopleOf(r) - seatsOfRequest(d, r.id).length)));
  return {
    initial: c((t) => t.source === 'INITIAL'),
    extra: c((t) => t.source === 'EXTRA'),
    total: d.tickets.length,
    allocated: c((t) => t.status === 'ALLOCATED'),
    held: c((t) => t.status === 'HELD'),
    available,
    blocked: c((t) => t.status === 'BLOCKED'),
    returned: c((t) => t.status === 'RETURNED'),
    expectedPeople,
    waitingPeople,
    confirmedShortage: Math.max(0, waitingPeople - available),
    expectedShortage: Math.max(0, waitingPeople + expectedPeople - available),
    extraRequested: sum(d.extraIssues.map((e) => e.requested_qty)),
    extraReceived: sum(d.extraIssues.map((e) => e.received_qty)),
  };
}

/** 요청별 배부 좌석 */
export function seatsOfRequest(d: MatchData, requestId: string): Ticket[] {
  const gIds = new Set(d.groups.filter((g) => g.request_id === requestId).map((g) => g.id));
  const tIds = new Set(d.allocations.filter((a) => gIds.has(a.group_id) && !a.cancelled_at).map((a) => a.ticket_id));
  return d.tickets.filter((t) => tIds.has(t.id));
}

/** 좌석 → 받은 사람 이름 */
export function ownerMap(d: MatchData): Map<string, string> {
  const gReq = new Map(d.groups.map((g) => [g.id, g.request_id]));
  const reqName = new Map(d.requests.map((r) => [r.id, d.personnel.find((p) => p.id === r.personnel_id)?.name ?? '']));
  const m = new Map<string, string>();
  for (const a of d.allocations) if (!a.cancelled_at) m.set(a.ticket_id, reqName.get(gReq.get(a.group_id) ?? '') ?? '');
  return m;
}
