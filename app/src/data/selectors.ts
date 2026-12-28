// 화면에서 쓰는 계산값: 재고 현황, 블록, 미도착 수요, 부족 수량
import type { MatchData, MatchRequest, Ticket } from './types';
import { buildBlocks, type Block } from '../engine/blocks';
import type { Venue } from '../engine/venue';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function availableTickets(d: MatchData): Ticket[] {
  return d.tickets.filter((t) => t.status === 'AVAILABLE');
}

/** extra: 이 요청 몫으로 미리 확보해 둔 좌석처럼 추천에 함께 넣을 좌석 */
export function blocksOf(venue: Venue, d: MatchData, extra: Ticket[] = []): Block[] {
  return buildBlocks(
    venue,
    [...availableTickets(d), ...extra].map((t) => ({ section: t.section, row: t.row_no, num: t.seat_no })),
  );
}

/** 이 요청 몫으로 미리 확보한 좌석 (DL-044) */
export function heldFor(d: MatchData, requestId: string): Ticket[] {
  return d.tickets.filter((t) => t.status === 'HELD' && t.held_for === requestId);
}

/** 아직 안 온 일행들의 예상 구성 (명단 기준). exceptId는 지금 배부 중인 요청 */
export function pendingGroups(d: MatchData, exceptId?: string): number[] {
  // 일부만 받아 간 요청의 남은 인원은 따로 오는 경우가 많아 연석 수요로 보지 않는다 (DL-037). 인원 수에만 포함
  return d.requests
    // 자기 몫 좌석을 미리 확보해 둔 요청은 이미 자리가 있으므로 남은 블록에서 찾지 않는다 (DL-044)
    .filter((r) => r.status === 'EXPECTED' && r.id !== exceptId && heldFor(d, r.id).length < peopleOf(r))
    .flatMap((r) => (r.condition === 'C' ? [sum(expectedAll(r))] : expectedAll(r)));
}

/** 배부 완료 상태지만 명단 요청 수보다 적게 받은 경우 남은 인원 */
export function remainingCheer(d: MatchData, r: MatchRequest): number {
  if (r.status !== 'ALLOCATED') return 0;
  return Math.max(0, cheerTarget(r) - seatsOfRequest(d, r.id).length);
}

/** 명단 + 명단 외 추가 요청 (DL-048) */
export const cheerTarget = (r: MatchRequest) => r.cheer_requested + (r.extra_cheer ?? 0);
export const familyTarget = (r: MatchRequest) => r.family_requested + (r.extra_family ?? 0);
export const expectedAll = (r: MatchRequest) => [...r.expected_groups, ...(r.extra_groups ?? [])];
export const peopleOf = (r: MatchRequest) => sum(r.actual_groups ?? expectedAll(r));

export interface Inventory {
  waitingLeft: number; // 도착 처리했지만 좌석을 못 받은 인원 (마감 후에도 계산)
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
  // 마감한 경기는 더 올 사람이 없으므로 수요/부족을 0으로 본다 (DL-051)
  const closed = d.match.status === 'CLOSED';
  const expectedPeople = closed ? 0 :
    sum(d.requests.filter((r) => r.status === 'EXPECTED').map(peopleOf)) + sum(d.requests.map((r) => remainingCheer(d, r)));
  // 도착했지만 아직 못 받은 인원 (같은 일행 추가 방문이면 이미 받은 좌석은 뺀다)
  const waitingLeft = sum(d.requests.filter((r) => r.status === 'ARRIVED').map((r) => Math.max(0, peopleOf(r) - seatsOfRequest(d, r.id).length)));
  const waitingPeople = closed ? 0 : waitingLeft;
  return {
    waitingLeft,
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
