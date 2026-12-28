// SupabaseRepo: 클라우드 PostgreSQL에 저장. 배부/취소/마감은 DB 함수(트랜잭션)로 처리한다.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Repo, AllocateGroup } from './repo';
import { LocalRepo, buildRequest, groupsFrom } from './repo';
import type { SeatRef } from '../engine/parser';
import type { Match, MatchData, MatchRequest, NewRequest, Personnel, RecommendationLog, RequestNumbers, TicketStatus } from './types';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_KEY as string | undefined;

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient | null {
  if (!URL || !KEY) return null;
  client ??= createClient(URL, KEY);
  return client;
}

/** 설정이 없으면 LocalRepo, 설정은 있는데 로그인 전이면 'login' */
export async function getRepo(): Promise<Repo | 'login' | null> {
  const sb = supabase();
  if (!sb) return new LocalRepo();
  const { data } = await sb.auth.getSession();
  return data.session ? new SupabaseRepo(sb) : 'login';
}

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

export class SupabaseRepo implements Repo {
  kind = 'supabase' as const;
  private sb: SupabaseClient;
  constructor(sb: SupabaseClient) {
    this.sb = sb;
  }

  private audit(match_id: string | null, entity: string, entity_id: string, action: string, detail: unknown = null) {
    return this.sb.from('audit_logs').insert({ match_id, entity, entity_id, action, detail });
  }

  async listMatches() {
    return check(await this.sb.from('matches').select('*').order('match_date', { ascending: false })) as Match[];
  }
  async createMatch(date: string, opponent: string) {
    const m = check(await this.sb.from('matches').insert({ match_date: date, opponent }).select().single()) as Match;
    await this.audit(m.id, 'match', m.id, 'create', { date, opponent });
    return m;
  }
  async loadMatch(id: string): Promise<MatchData> {
    const sb = this.sb;
    const [match, tickets, requests, allocations, extraIssues, inv] = await Promise.all([
      sb.from('matches').select('*').eq('id', id).single(),
      sb.from('tickets').select('*').eq('match_id', id),
      sb.from('match_requests').select('*').eq('match_id', id),
      sb.from('allocations').select('*').eq('match_id', id),
      sb.from('extra_issues').select('*').eq('match_id', id).order('requested_at'),
      sb.from('inventory_counts').select('*').eq('match_id', id).maybeSingle(),
    ]);
    const reqs = check(requests) as MatchRequest[];
    const reqIds = reqs.map((r) => r.id);
    const [personnelAll, groups, family] = await Promise.all([
      sb.from('personnel').select('*').order('seq'),
      reqIds.length ? sb.from('request_groups').select('*').in('request_id', reqIds) : Promise.resolve({ data: [], error: null }),
      reqIds.length ? sb.from('family_entries').select('*').in('request_id', reqIds) : Promise.resolve({ data: [], error: null }),
    ]);
    return {
      match: check(match),
      tickets: check(tickets),
      personnel: check(personnelAll) as Personnel[], // 제외된 인원 포함 (화면에서 거른다)
      requests: reqs,
      groups: check(groups),
      allocations: check(allocations),
      extraIssues: check(extraIssues),
      familyEntries: check(family),
      inventoryCount: check(inv),
    } as MatchData;
  }
  async addTickets(matchId: string, seats: SeatRef[], source: 'INITIAL' | 'EXTRA', extraIssueId: string | null = null) {
    const rows = seats.map((s) => ({ match_id: matchId, section: s.section, row_no: s.row, seat_no: s.num, source, extra_issue_id: extraIssueId }));
    const r = await this.sb.from('tickets').insert(rows);
    if (r.error) throw new Error(r.error.code === '23505' ? '이미 등록된 좌석이 있습니다' : r.error.message);
    await this.audit(matchId, 'ticket', '-', 'add', { count: seats.length, source });
  }
  async setTicketStatus(matchId: string, ids: string[], status: TicketStatus) {
    check(await this.sb.from('tickets').update({ status, held_for: null }).in('id', ids).neq('status', 'ALLOCATED'));
    await this.audit(matchId, 'ticket', ids.join(','), 'status', { status });
  }
  async holdSeats(matchId: string, requestId: string, ids: string[]) {
    const rows = check(await this.sb.from('tickets').update({ status: 'HELD', held_for: requestId }).in('id', ids).eq('status', 'AVAILABLE').select('id')) as { id: string }[];
    if (rows.length !== ids.length) throw new Error('일부 좌석의 상태가 바뀌었습니다. 새로고침 후 다시 확보하세요');
    await this.audit(matchId, 'ticket', ids.join(','), 'hold', { requestId });
  }
  async releaseSeats(matchId: string, ids: string[]) {
    check(await this.sb.from('tickets').update({ status: 'AVAILABLE', held_for: null }).in('id', ids).eq('status', 'HELD'));
    await this.audit(matchId, 'ticket', ids.join(','), 'release', {});
  }
  async removeTickets(matchId: string, ids: string[]) {
    const r = await this.sb.from('tickets').delete().in('id', ids).in('status', ['AVAILABLE', 'BLOCKED']);
    if (r.error) throw new Error(r.error.code === '23503' ? '배부 이력이 있는 좌석은 삭제할 수 없습니다' : r.error.message);
    await this.audit(matchId, 'ticket', ids.join(','), 'remove', { count: ids.length });
  }
  async deleteMatch(matchId: string) {
    check(await this.sb.from('matches').delete().eq('id', matchId));
    await this.audit(null, 'match', matchId, 'delete');
  }
  private async nextSeq() {
    const r = check(await this.sb.from('personnel').select('seq').lt('seq', 999).order('seq', { ascending: false }).limit(1)) as { seq: number }[];
    return (r[0]?.seq ?? 0) + 1;
  }
  async saveRequestNumbers(matchId: string, rows: RequestNumbers[]) {
    const upd = rows.filter((x) => x.request_id);
    for (const x of upd) {
      check(
        await this.sb
          .from('match_requests')
          .update({ cheer_requested: x.cheer, family_requested: x.family, note: x.note, expected_groups: groupsFrom(x.note, x.cheer) })
          .eq('id', x.request_id!),
      );
    }
    const ins = rows.filter((x) => !x.request_id);
    if (ins.length) {
      const ps = check(await this.sb.from('personnel').select('*').in('id', ins.map((x) => x.personnel_id))) as Personnel[];
      const recs = ins.map((x) => {
        const p = ps.find((q) => q.id === x.personnel_id)!;
        const { id: _id, ...rest } = buildRequest(matchId, p.id, { name: p.name, role: p.role, cheer: x.cheer, family: x.family, note: x.note, source: 'ROSTER' });
        void _id;
        return rest;
      });
      check(await this.sb.from('match_requests').insert(recs));
    }
    await this.audit(matchId, 'request', '-', 'numbers', { count: rows.length });
  }
  async addPersonnel(name: string, role: string) {
    const ex = check(await this.sb.from('personnel').select('id').eq('name', name).eq('role', role)) as { id: string }[];
    if (ex.length) check(await this.sb.from('personnel').update({ active: true }).eq('id', ex[0].id));
    else check(await this.sb.from('personnel').insert({ name, role, seq: await this.nextSeq() }));
    await this.audit(null, 'personnel', name, 'add', { role });
  }
  async updatePersonnel(id: string, patch: Partial<Personnel>) {
    check(await this.sb.from('personnel').update(patch).eq('id', id));
    await this.audit(null, 'personnel', id, 'update', patch);
  }
  async deletePersonnel(ids: string[]) {
    // 빈 요청(응원/가족 0, 명단 경로, 배부/가족 입장 기록 없음)은 함께 지운다. 실제 기록이 있는 사람만 남긴다
    const reqs = check(
      await this.sb.from('match_requests').select('id, personnel_id, cheer_requested, family_requested, source').in('personnel_id', ids),
    ) as { id: string; personnel_id: string; cheer_requested: number; family_requested: number; source: string }[];
    const reqIds = reqs.map((r) => r.id);
    const [g, f] = reqIds.length
      ? await Promise.all([
          this.sb.from('request_groups').select('request_id').in('request_id', reqIds),
          this.sb.from('family_entries').select('request_id').in('request_id', reqIds),
        ])
      : [{ data: [], error: null }, { data: [], error: null }];
    const busy = new Set([...(check(g) as { request_id: string }[]), ...(check(f) as { request_id: string }[])].map((x) => x.request_id));
    const real = new Set(
      reqs.filter((r) => r.cheer_requested !== 0 || r.family_requested !== 0 || r.source !== 'ROSTER' || busy.has(r.id)).map((r) => r.personnel_id),
    );
    const del = ids.filter((id) => !real.has(id));
    if (del.length) {
      check(await this.sb.from('match_requests').delete().in('personnel_id', del));
      check(await this.sb.from('personnel').delete().in('id', del));
    }
    const keptRows = real.size ? (check(await this.sb.from('personnel').select('name').in('id', [...real])) as { name: string }[]) : [];
    await this.audit(null, 'personnel', del.join(','), 'delete', { deleted: del.length });
    return { deleted: del.length, kept: keptRows.map((r) => r.name) };
  }
  async setSquadOrder(list: { name: string; role: string }[]) {
    const all = check(await this.sb.from('personnel').select('*')) as Personnel[];
    const keep = new Set<string>();
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      const p = all.find((q) => q.name === x.name && (q.role === x.role || !x.role));
      if (p) {
        check(await this.sb.from('personnel').update({ seq: i + 1, active: true }).eq('id', p.id));
        keep.add(p.id);
      } else {
        const n = check(await this.sb.from('personnel').insert({ name: x.name, role: x.role, seq: i + 1 }).select().single()) as Personnel;
        keep.add(n.id);
      }
    }
    const drop = all.filter((p) => !keep.has(p.id)).map((p) => p.id);
    if (drop.length) check(await this.sb.from('personnel').update({ active: false }).in('id', drop));
    await this.audit(null, 'personnel', '-', 'order', { count: list.length });
  }
  async addRequests(matchId: string, reqs: NewRequest[]) {
    const known = check(await this.sb.from('personnel').select('*')) as Personnel[];
    let seq = await this.nextSeq();
    const fresh = reqs.filter((r) => !known.some((k) => k.name === r.name && k.role === r.role));
    if (fresh.length) check(await this.sb.from('personnel').insert(fresh.map((r) => ({ name: r.name, role: r.role, seq: seq++ }))));
    // 순번이 없는 기존 인원(999)은 입력 순서대로 순번을 매긴다
    for (const r of reqs) {
      const k = known.find((x) => x.name === r.name && x.role === r.role);
      if (k && (k.seq ?? 999) >= 999) check(await this.sb.from('personnel').update({ seq: seq++, active: true }).eq('id', k.id));
    }
    const people = check(await this.sb.from('personnel').select('*')) as Personnel[];
    const rows = reqs.map((r) => {
      const p = people.find((x) => x.name === r.name && x.role === r.role)!;
      const { id: _id, ...rest } = buildRequest(matchId, p.id, r);
      void _id;
      return rest;
    });
    check(await this.sb.from('match_requests').insert(rows));
    await this.audit(matchId, 'request', '-', 'create', { count: reqs.length });
  }
  async deleteRequest(matchId: string, id: string) {
    const [g, f] = await Promise.all([
      this.sb.from('request_groups').select('id').eq('request_id', id).limit(1),
      this.sb.from('family_entries').select('id').eq('request_id', id).limit(1),
    ]);
    if ((check(g) as unknown[]).length || (check(f) as unknown[]).length)
      throw new Error('배부나 가족석 입장 기록이 있는 요청은 삭제할 수 없습니다. 배부 취소 후 다시 시도하세요');
    check(await this.sb.from('match_requests').delete().eq('id', id));
    await this.audit(matchId, 'request', id, 'delete');
  }
  async updateRequest(id: string, patch: Partial<MatchRequest>) {
    const p = { ...patch };
    if (p.status === 'ARRIVED') p.arrived_at = p.arrived_at ?? new Date().toISOString();
    const r = check(await this.sb.from('match_requests').update(p).eq('id', id).select('match_id').single()) as { match_id: string };
    await this.audit(r.match_id, 'request', id, 'update', patch);
  }
  async allocate(matchId: string, requestId: string, groups: AllocateGroup[]) {
    const p_groups = groups.map((g) => ({ size: g.size, seq: g.seq, ticket_ids: g.ticketIds }));
    check(await this.sb.rpc('allocate_seats', { p_match: matchId, p_request: requestId, p_groups }));
  }
  async cancelAllocation(matchId: string, requestId: string) {
    check(await this.sb.rpc('cancel_allocation', { p_match: matchId, p_request: requestId }));
  }
  async addExtraIssue(matchId: string, qty: number, blocks: string, reason: 'DEMAND' | 'FRAGMENTATION') {
    check(await this.sb.from('extra_issues').insert({ match_id: matchId, requested_qty: qty, requested_blocks: blocks, reason }));
    await this.audit(matchId, 'extra_issue', '-', 'request', { qty, blocks, reason });
  }
  async receiveExtra(matchId: string, issueId: string, seats: SeatRef[]) {
    await this.addTickets(matchId, seats, 'EXTRA', issueId);
    const cur = check(await this.sb.from('extra_issues').select('received_qty').eq('id', issueId).single()) as { received_qty: number };
    check(await this.sb.from('extra_issues').update({ received_qty: cur.received_qty + seats.length, received_at: new Date().toISOString() }).eq('id', issueId));
  }
  async addFamilyEntry(matchId: string, requestId: string, count: number) {
    check(await this.sb.from('family_entries').insert({ request_id: requestId, entered_count: count }));
    // 가족석만 요청한 사람은 입장하면 완료 처리
    check(
      await this.sb
        .from('match_requests')
        .update({ status: 'ALLOCATED', arrived_at: new Date().toISOString() })
        .eq('id', requestId)
        .eq('cheer_requested', 0)
        .eq('status', 'EXPECTED')
        .is('actual_groups', null),
    );
    await this.audit(matchId, 'family', requestId, 'enter', { count });
  }
  async deleteFamilyEntry(matchId: string, entryId: string) {
    const e = check(await this.sb.from('family_entries').select('request_id').eq('id', entryId).single()) as { request_id: string };
    check(await this.sb.from('family_entries').delete().eq('id', entryId));
    const [left, grp] = await Promise.all([
      this.sb.from('family_entries').select('id').eq('request_id', e.request_id).limit(1),
      this.sb.from('request_groups').select('id').eq('request_id', e.request_id).limit(1),
    ]);
    if (!(check(left) as unknown[]).length && !(check(grp) as unknown[]).length)
      check(await this.sb.from('match_requests').update({ status: 'EXPECTED' }).eq('id', e.request_id).eq('cheer_requested', 0).eq('status', 'ALLOCATED'));
    await this.audit(matchId, 'family', entryId, 'delete');
  }
  async closeMatch(matchId: string, physicalRemaining: number) {
    check(await this.sb.rpc('close_match', { p_match: matchId, p_physical: physicalRemaining }));
  }
  async reopenMatch(matchId: string) {
    // 마감 때 회수(RETURNED)된 좌석은 확보 중이던 좌석이면 다시 확보, 아니면 배부 가능으로
    check(await this.sb.from('tickets').update({ status: 'HELD' }).eq('match_id', matchId).eq('status', 'RETURNED').not('held_for', 'is', null));
    check(await this.sb.from('tickets').update({ status: 'AVAILABLE' }).eq('match_id', matchId).eq('status', 'RETURNED'));
    check(await this.sb.from('match_requests').update({ status: 'EXPECTED' }).eq('match_id', matchId).eq('status', 'NO_SHOW'));
    check(await this.sb.from('inventory_counts').delete().eq('match_id', matchId));
    check(await this.sb.from('matches').update({ status: 'LIVE' }).eq('id', matchId));
    await this.audit(matchId, 'match', matchId, 'reopen', {});
  }
  async logRecommendation(log: Omit<RecommendationLog, 'id' | 'created_at'>) {
    await this.sb.from('recommendation_logs').insert(log);
  }
  async exportAll() {
    return this.listMatches();
  }
}
