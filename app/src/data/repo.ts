// 저장소 인터페이스. LocalRepo(폰 브라우저)와 SupabaseRepo(클라우드 DB)가 같은 메서드를 구현한다.
import type { SeatRef } from '../engine/parser';
import { parseComposition } from '../engine/parser';
import type {
  Allocation, AuditLog, ExtraIssue, FamilyEntry, InventoryCount, Match, MatchData, MatchRequest,
  NewRequest, Personnel, RecommendationLog, RequestGroup, RequestNumbers, Ticket, TicketStatus,
} from './types';

export interface AllocateGroup {
  size: number;
  seq: number;
  ticketIds: string[];
}

export interface Repo {
  kind: 'local' | 'supabase';
  listMatches(): Promise<Match[]>;
  createMatch(date: string, opponent: string): Promise<Match>;
  loadMatch(id: string): Promise<MatchData>;
  addTickets(matchId: string, seats: SeatRef[], source: 'INITIAL' | 'EXTRA', extraIssueId?: string | null): Promise<void>;
  setTicketStatus(matchId: string, ids: string[], status: TicketStatus): Promise<void>;
  /** 좌석을 특정 요청 몫으로 미리 확보 (HELD) / 해제 (AVAILABLE) */
  holdSeats(matchId: string, requestId: string, ids: string[]): Promise<void>;
  releaseSeats(matchId: string, ids: string[]): Promise<void>;
  removeTickets(matchId: string, ids: string[]): Promise<void>;
  deleteMatch(matchId: string): Promise<void>;
  addRequests(matchId: string, reqs: NewRequest[]): Promise<void>;
  saveRequestNumbers(matchId: string, rows: RequestNumbers[]): Promise<void>;
  addPersonnel(name: string, role: string): Promise<void>;
  updatePersonnel(id: string, patch: Partial<Personnel>): Promise<void>;
  /** 선수단 순서 일괄 지정: 목록 순서대로 순번 1..n, 목록에 없는 인원은 제외 처리 */
  setSquadOrder(list: { name: string; role: string }[]): Promise<void>;
  /** 인원 영구 삭제. 경기 기록(요청)이 남아 있는 인원은 지우지 않고 이름을 돌려준다 */
  deletePersonnel(ids: string[]): Promise<{ deleted: number; kept: string[] }>;
  updateRequest(id: string, patch: Partial<MatchRequest>): Promise<void>;
  /** 잘못 만든 요청 삭제 (배부나 가족석 입장 기록이 없을 때만) */
  deleteRequest(matchId: string, id: string): Promise<void>;
  allocate(matchId: string, requestId: string, groups: AllocateGroup[]): Promise<void>;
  cancelAllocation(matchId: string, requestId: string): Promise<void>;
  addExtraIssue(matchId: string, qty: number, blocks: string, reason: 'DEMAND' | 'FRAGMENTATION'): Promise<void>;
  receiveExtra(matchId: string, issueId: string, seats: SeatRef[]): Promise<void>;
  addFamilyEntry(matchId: string, requestId: string, count: number): Promise<void>;
  deleteFamilyEntry(matchId: string, entryId: string): Promise<void>;
  closeMatch(matchId: string, physicalRemaining: number): Promise<void>;
  /** 마감 취소: 회수한 좌석과 미방문 처리를 되돌린다 (DL-051) */
  reopenMatch(matchId: string): Promise<void>;
  logRecommendation(log: Omit<RecommendationLog, 'id' | 'created_at'>): Promise<void>;
  exportAll(): Promise<unknown>;
}

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

export const groupsFrom = (note: string, cheer: number) => parseComposition(note, cheer) ?? (cheer > 0 ? [cheer] : []);

export function buildRequest(matchId: string, personnelId: string, r: NewRequest): MatchRequest {
  const comp = parseComposition(r.note, r.cheer);
  return {
    id: uid(),
    match_id: matchId,
    personnel_id: personnelId,
    cheer_requested: r.cheer,
    family_requested: r.family,
    note: r.note,
    source: r.source,
    condition: 'A',
    front_requested: /앞/.test(r.note),
    expected_groups: comp ?? (r.cheer > 0 ? [r.cheer] : []),
    actual_groups: null,
    status: r.source === 'ONSITE' && !r.pending ? 'ARRIVED' : 'EXPECTED',
    arrived_at: r.source === 'ONSITE' && !r.pending ? now() : null,
  };
}

// ---------------------------------------------------------------
// LocalRepo: 폰 브라우저(localStorage)에 전체를 저장. Supabase 연결 전 임시 사용.
// ---------------------------------------------------------------
interface Store {
  matches: Match[];
  tickets: Ticket[];
  personnel: Personnel[];
  requests: MatchRequest[];
  groups: RequestGroup[];
  allocations: Allocation[];
  extraIssues: ExtraIssue[];
  familyEntries: FamilyEntry[];
  inventoryCounts: InventoryCount[];
  recLogs: RecommendationLog[];
  audit: AuditLog[];
}

const KEY = 'vto:v1';
const empty = (): Store => ({
  matches: [], tickets: [], personnel: [], requests: [], groups: [], allocations: [],
  extraIssues: [], familyEntries: [], inventoryCounts: [], recLogs: [], audit: [],
});

export class LocalRepo implements Repo {
  kind = 'local' as const;
  private s: Store;
  private key: string;
  /** 체험 데이터 전체 삭제 */
  reset() { this.s = empty(); this.save(); }
  /** key: 체험 모드는 따로 저장해 실제 기록과 섞이지 않게 한다 (DL-052) */
  constructor(key: string = KEY) {
    this.key = key;
    let s = empty();
    try {
      const raw = localStorage.getItem(key);
      if (raw) s = { ...s, ...JSON.parse(raw) };
    } catch { /* 저장소 없음 */ }
    this.s = s;
  }
  private save() {
    try { localStorage.setItem(this.key, JSON.stringify(this.s)); } catch { /* 용량 초과 등 */ }
  }
  private log(match_id: string | null, entity: string, entity_id: string, action: string, detail: unknown = null) {
    this.s.audit.push({ id: uid(), match_id, entity, entity_id, action, detail, at: now() });
  }

  async listMatches() {
    return [...this.s.matches].sort((a, b) => b.match_date.localeCompare(a.match_date));
  }
  async createMatch(date: string, opponent: string) {
    const m: Match = { id: uid(), match_date: date, opponent, status: 'READY', created_at: now() };
    this.s.matches.push(m);
    this.log(m.id, 'match', m.id, 'create', { date, opponent });
    this.save();
    return m;
  }
  async loadMatch(id: string): Promise<MatchData> {
    const s = this.s;
    const match = s.matches.find((m) => m.id === id);
    if (!match) throw new Error('경기를 찾을 수 없습니다');
    const requests = s.requests.filter((r) => r.match_id === id);
    const reqIds = new Set(requests.map((r) => r.id));
    return {
      match,
      tickets: s.tickets.filter((t) => t.match_id === id),
      personnel: s.personnel, // 제외된 인원도 선수단 관리에서 보이도록 전체를 넘긴다
      requests,
      groups: s.groups.filter((g) => reqIds.has(g.request_id)),
      allocations: s.allocations.filter((a) => a.match_id === id),
      extraIssues: s.extraIssues.filter((e) => e.match_id === id),
      familyEntries: s.familyEntries.filter((f) => reqIds.has(f.request_id)),
      inventoryCount: s.inventoryCounts.find((c) => c.match_id === id) ?? null,
    };
  }
  async addTickets(matchId: string, seats: SeatRef[], source: 'INITIAL' | 'EXTRA', extraIssueId: string | null = null) {
    const have = new Set(this.s.tickets.filter((t) => t.match_id === matchId).map((t) => `${t.section}-${t.row_no}-${t.seat_no}`));
    const dup = seats.filter((x) => have.has(`${x.section}-${x.row}-${x.num}`));
    if (dup.length) throw new Error(`이미 등록된 좌석이 ${dup.length}개 있습니다`);
    for (const x of seats)
      this.s.tickets.push({ id: uid(), match_id: matchId, section: x.section, row_no: x.row, seat_no: x.num, source, extra_issue_id: extraIssueId, status: 'AVAILABLE' });
    this.log(matchId, 'ticket', '-', 'add', { count: seats.length, source });
    this.save();
  }
  async setTicketStatus(matchId: string, ids: string[], status: TicketStatus) {
    for (const t of this.s.tickets) if (ids.includes(t.id)) {
      if (t.status === 'ALLOCATED') throw new Error('배부 완료 좌석은 배부 취소로만 변경할 수 있습니다');
      t.status = status;
      t.held_for = null;
    }
    this.log(matchId, 'ticket', ids.join(','), 'status', { status });
    this.save();
  }
  async holdSeats(matchId: string, requestId: string, ids: string[]) {
    const ts = this.s.tickets.filter((t) => ids.includes(t.id));
    if (ts.some((t) => t.status !== 'AVAILABLE')) throw new Error('배부 가능 좌석만 확보할 수 있습니다');
    for (const t of ts) { t.status = 'HELD'; t.held_for = requestId; }
    this.log(matchId, 'ticket', ids.join(','), 'hold', { requestId });
    this.save();
  }
  async releaseSeats(matchId: string, ids: string[]) {
    for (const t of this.s.tickets) if (ids.includes(t.id) && t.status === 'HELD') { t.status = 'AVAILABLE'; t.held_for = null; }
    this.log(matchId, 'ticket', ids.join(','), 'release', {});
    this.save();
  }
  async removeTickets(matchId: string, ids: string[]) {
    const used = new Set(this.s.allocations.map((a) => a.ticket_id));
    const bad = this.s.tickets.filter((t) => ids.includes(t.id) && (used.has(t.id) || !['AVAILABLE', 'BLOCKED'].includes(t.status)));
    if (bad.length) throw new Error('배부 이력이 있는 좌석은 삭제할 수 없습니다');
    this.s.tickets = this.s.tickets.filter((t) => !ids.includes(t.id));
    this.log(matchId, 'ticket', ids.join(','), 'remove', { count: ids.length });
    this.save();
  }
  async deleteMatch(matchId: string) {
    const s = this.s;
    const reqIds = new Set(s.requests.filter((r) => r.match_id === matchId).map((r) => r.id));
    s.matches = s.matches.filter((m) => m.id !== matchId);
    s.tickets = s.tickets.filter((t) => t.match_id !== matchId);
    s.requests = s.requests.filter((r) => r.match_id !== matchId);
    s.groups = s.groups.filter((g) => !reqIds.has(g.request_id));
    s.allocations = s.allocations.filter((a) => a.match_id !== matchId);
    s.extraIssues = s.extraIssues.filter((e) => e.match_id !== matchId);
    s.familyEntries = s.familyEntries.filter((f) => !reqIds.has(f.request_id));
    s.inventoryCounts = s.inventoryCounts.filter((c) => c.match_id !== matchId);
    s.recLogs = s.recLogs.filter((l) => l.match_id !== matchId);
    this.log(null, 'match', matchId, 'delete');
    this.save();
  }
  private nextSeq() {
    return Math.max(0, ...this.s.personnel.map((p) => (p.seq ?? 0) < 999 ? p.seq ?? 0 : 0)) + 1;
  }
  async saveRequestNumbers(matchId: string, rows: RequestNumbers[]) {
    for (const x of rows) {
      const r = x.request_id ? this.s.requests.find((q) => q.id === x.request_id) : undefined;
      if (r) {
        r.cheer_requested = x.cheer;
        r.family_requested = x.family;
        r.note = x.note;
        r.expected_groups = groupsFrom(x.note, x.cheer);
        r.front_requested = /앞/.test(x.note) || r.front_requested;
      } else {
        const p = this.s.personnel.find((q) => q.id === x.personnel_id)!;
        this.s.requests.push(buildRequest(matchId, p.id, { name: p.name, role: p.role, cheer: x.cheer, family: x.family, note: x.note, source: 'ROSTER' }));
      }
    }
    this.log(matchId, 'request', '-', 'numbers', { count: rows.length });
    this.save();
  }
  async addPersonnel(name: string, role: string) {
    const ex = this.s.personnel.find((p) => p.name === name && p.role === role);
    if (ex) ex.active = true;
    else this.s.personnel.push({ id: uid(), name, role, seq: this.nextSeq(), active: true });
    this.log(null, 'personnel', name, 'add', { role });
    this.save();
  }
  async updatePersonnel(id: string, patch: Partial<Personnel>) {
    const p = this.s.personnel.find((x) => x.id === id);
    if (p) Object.assign(p, patch);
    this.log(null, 'personnel', id, 'update', patch);
    this.save();
  }
  async deletePersonnel(ids: string[]) {
    // 빈 요청(응원/가족 0, 명단 경로, 배부/가족 입장 기록 없음)은 함께 지운다. 실제 기록이 있는 사람만 남긴다
    const groupsByReq = new Set(this.s.groups.map((g) => g.request_id));
    const famByReq = new Set(this.s.familyEntries.map((f) => f.request_id));
    const isEmpty = (r: MatchRequest) =>
      r.cheer_requested === 0 && r.family_requested === 0 && r.source === 'ROSTER' && !groupsByReq.has(r.id) && !famByReq.has(r.id);
    const real = new Set(this.s.requests.filter((r) => ids.includes(r.personnel_id) && !isEmpty(r)).map((r) => r.personnel_id));
    const del = ids.filter((id) => !real.has(id));
    this.s.requests = this.s.requests.filter((r) => !del.includes(r.personnel_id));
    const kept = this.s.personnel.filter((p) => real.has(p.id)).map((p) => p.name);
    this.s.personnel = this.s.personnel.filter((p) => !del.includes(p.id));
    this.log(null, 'personnel', del.join(','), 'delete', { deleted: del.length, kept });
    this.save();
    return { deleted: del.length, kept };
  }
  async setSquadOrder(list: { name: string; role: string }[]) {
    const keep = new Set<string>();
    list.forEach((x, i) => {
      let p = this.s.personnel.find((q) => q.name === x.name && (q.role === x.role || !x.role));
      if (!p) {
        p = { id: uid(), name: x.name, role: x.role, seq: i + 1, active: true };
        this.s.personnel.push(p);
      }
      p.seq = i + 1;
      p.active = true;
      keep.add(p.id);
    });
    for (const p of this.s.personnel) if (!keep.has(p.id)) p.active = false;
    this.log(null, 'personnel', '-', 'order', { count: list.length });
    this.save();
  }
  async addRequests(matchId: string, reqs: NewRequest[]) {
    for (const r of reqs) {
      let p = this.s.personnel.find((x) => x.name === r.name && x.role === r.role);
      if (p && (p.seq ?? 999) >= 999) p.seq = this.nextSeq();
      if (!p) {
        p = { id: uid(), name: r.name, role: r.role, seq: this.nextSeq(), active: true };
        this.s.personnel.push(p);
      }
      const req = buildRequest(matchId, p.id, r);
      this.s.requests.push(req);
      this.log(matchId, 'request', req.id, 'create', r);
    }
    this.save();
  }
  async deleteRequest(matchId: string, id: string) {
    if (this.s.groups.some((g) => g.request_id === id) || this.s.familyEntries.some((f) => f.request_id === id))
      throw new Error('배부나 가족석 입장 기록이 있는 요청은 삭제할 수 없습니다. 배부 취소 후 다시 시도하세요');
    this.s.requests = this.s.requests.filter((r) => r.id !== id);
    this.log(matchId, 'request', id, 'delete');
    this.save();
  }
  async updateRequest(id: string, patch: Partial<MatchRequest>) {
    const r = this.s.requests.find((x) => x.id === id);
    if (!r) throw new Error('요청을 찾을 수 없습니다');
    if (patch.status === 'ARRIVED' && !r.arrived_at) patch.arrived_at = now();
    Object.assign(r, patch);
    this.log(r.match_id, 'request', id, 'update', patch);
    this.save();
  }
  async allocate(matchId: string, requestId: string, groups: AllocateGroup[]) {
    // 트랜잭션: 전부 AVAILABLE이어야 한 번에 반영
    const ids = groups.flatMap((g) => g.ticketIds);
    const ts = ids.map((id) => this.s.tickets.find((t) => t.id === id));
    if (ts.some((t) => !t || t.match_id !== matchId || t.status !== 'AVAILABLE'))
      throw new Error('좌석 상태가 변경되었습니다. 다시 추천받으세요');
    if (new Set(ids).size !== ids.length) throw new Error('같은 좌석이 중복 선택되었습니다');
    const r = this.s.requests.find((x) => x.id === requestId)!;
    const at = now();
    for (const g of groups) {
      const grp: RequestGroup = { id: uid(), request_id: requestId, size: g.size, seq: g.seq };
      this.s.groups.push(grp);
      for (const tid of g.ticketIds) this.s.allocations.push({ id: uid(), match_id: matchId, group_id: grp.id, ticket_id: tid, allocated_at: at, cancelled_at: null });
    }
    for (const t of ts) t!.status = 'ALLOCATED';
    // 실제 구성 인원을 다 받았으면 배부 완료, 일부만 받았으면(티켓 부족) 도착 상태 유지
    const myGroups = new Set(this.s.groups.filter((g) => g.request_id === requestId).map((g) => g.id));
    const got = this.s.allocations.filter((a) => myGroups.has(a.group_id) && !a.cancelled_at).length;
    const want = (r.actual_groups ?? [...r.expected_groups, ...(r.extra_groups ?? [])]).reduce((a, b) => a + b, 0);
    r.status = got >= want ? 'ALLOCATED' : 'ARRIVED';
    if (!r.arrived_at) r.arrived_at = at;
    this.log(matchId, 'allocation', requestId, 'allocate', { groups });
    this.save();
  }
  async cancelAllocation(matchId: string, requestId: string) {
    const gIds = new Set(this.s.groups.filter((g) => g.request_id === requestId).map((g) => g.id));
    const at = now();
    for (const a of this.s.allocations) if (gIds.has(a.group_id) && !a.cancelled_at) {
      a.cancelled_at = at;
      const t = this.s.tickets.find((x) => x.id === a.ticket_id);
      if (t) t.status = 'AVAILABLE';
    }
    const r = this.s.requests.find((x) => x.id === requestId);
    if (r) r.status = 'ARRIVED';
    this.log(matchId, 'allocation', requestId, 'cancel');
    this.save();
  }
  async addExtraIssue(matchId: string, qty: number, blocks: string, reason: 'DEMAND' | 'FRAGMENTATION') {
    const e: ExtraIssue = { id: uid(), match_id: matchId, requested_qty: qty, requested_blocks: blocks, reason, received_qty: 0, requested_at: now(), received_at: null };
    this.s.extraIssues.push(e);
    this.log(matchId, 'extra_issue', e.id, 'request', { qty, blocks, reason });
    this.save();
  }
  async receiveExtra(matchId: string, issueId: string, seats: SeatRef[]) {
    await this.addTickets(matchId, seats, 'EXTRA', issueId);
    const e = this.s.extraIssues.find((x) => x.id === issueId);
    if (e) {
      e.received_qty += seats.length;
      e.received_at = now();
    }
    this.log(matchId, 'extra_issue', issueId, 'receive', { count: seats.length });
    this.save();
  }
  async addFamilyEntry(matchId: string, requestId: string, count: number) {
    this.s.familyEntries.push({ id: uid(), request_id: requestId, entered_count: count, entered_at: now() });
    // 가족석만 요청한 사람은 입장하면 완료 처리 (응원석이 있는 사람의 상태는 응원석 배부 기준)
    const r = this.s.requests.find((x) => x.id === requestId);
    if (r && r.cheer_requested + (r.extra_cheer ?? 0) === 0 && !(r.actual_groups ?? []).length && r.status === 'EXPECTED') {
      r.status = 'ALLOCATED';
      r.arrived_at = r.arrived_at ?? now();
    }
    this.log(matchId, 'family', requestId, 'enter', { count });
    this.save();
  }
  async deleteFamilyEntry(matchId: string, entryId: string) {
    const e = this.s.familyEntries.find((f) => f.id === entryId);
    this.s.familyEntries = this.s.familyEntries.filter((f) => f.id !== entryId);
    const r = e && this.s.requests.find((x) => x.id === e.request_id);
    if (r && r.cheer_requested === 0 && r.status === 'ALLOCATED' && !this.s.familyEntries.some((f) => f.request_id === r.id) && !this.s.groups.some((g) => g.request_id === r.id))
      r.status = 'EXPECTED';
    this.log(matchId, 'family', entryId, 'delete');
    this.save();
  }
  async closeMatch(matchId: string, physicalRemaining: number) {
    const left = this.s.tickets.filter((t) => t.match_id === matchId && (t.status === 'AVAILABLE' || t.status === 'HELD'));
    for (const t of left) t.status = 'RETURNED';
    for (const r of this.s.requests) if (r.match_id === matchId && r.status === 'EXPECTED') r.status = 'NO_SHOW';
    this.s.inventoryCounts = this.s.inventoryCounts.filter((c) => c.match_id !== matchId);
    this.s.inventoryCounts.push({ match_id: matchId, physical_remaining: physicalRemaining, system_remaining: left.length, counted_at: now() });
    const m = this.s.matches.find((x) => x.id === matchId);
    if (m) m.status = 'CLOSED';
    this.log(matchId, 'match', matchId, 'close', { physicalRemaining, systemRemaining: left.length });
    this.save();
  }
  async reopenMatch(matchId: string) {
    for (const t of this.s.tickets) if (t.match_id === matchId && t.status === 'RETURNED') t.status = t.held_for ? 'HELD' : 'AVAILABLE';
    for (const r of this.s.requests) if (r.match_id === matchId && r.status === 'NO_SHOW') r.status = 'EXPECTED';
    this.s.inventoryCounts = this.s.inventoryCounts.filter((c) => c.match_id !== matchId);
    const m = this.s.matches.find((x) => x.id === matchId);
    if (m) m.status = 'LIVE';
    this.log(matchId, 'match', matchId, 'reopen', {});
    this.save();
  }
  async logRecommendation(log: Omit<RecommendationLog, 'id' | 'created_at'>) {
    this.s.recLogs.push({ ...log, id: uid(), created_at: now() });
    this.save();
  }
  async exportAll() {
    return this.s;
  }
}
