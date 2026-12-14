// SupabaseRepo: 클라우드 PostgreSQL에 저장. 배부/취소/마감은 DB 함수(트랜잭션)로 처리한다.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Repo, AllocateGroup } from './repo';
import { LocalRepo, buildRequest } from './repo';
import type { SeatRef } from '../engine/parser';
import type { Match, MatchData, MatchRequest, NewRequest, RecommendationLog, TicketStatus } from './types';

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
    const pIds = [...new Set(reqs.map((r) => r.personnel_id))];
    const [personnel, groups, family] = await Promise.all([
      pIds.length ? sb.from('personnel').select('*').in('id', pIds) : Promise.resolve({ data: [], error: null }),
      reqIds.length ? sb.from('request_groups').select('*').in('request_id', reqIds) : Promise.resolve({ data: [], error: null }),
      reqIds.length ? sb.from('family_entries').select('*').in('request_id', reqIds) : Promise.resolve({ data: [], error: null }),
    ]);
    return {
      match: check(match),
      tickets: check(tickets),
      personnel: check(personnel),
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
    check(await this.sb.from('tickets').update({ status }).in('id', ids).neq('status', 'ALLOCATED'));
    await this.audit(matchId, 'ticket', ids.join(','), 'status', { status });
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
  async addRequests(matchId: string, reqs: NewRequest[]) {
    const people = check(
      await this.sb.from('personnel').upsert(reqs.map((r) => ({ name: r.name, role: r.role })), { onConflict: 'name,role' }).select(),
    ) as { id: string; name: string; role: string }[];
    const rows = reqs.map((r) => {
      const p = people.find((x) => x.name === r.name && x.role === r.role)!;
      const { id: _id, ...rest } = buildRequest(matchId, p.id, r);
      void _id;
      return rest;
    });
    check(await this.sb.from('match_requests').insert(rows));
    await this.audit(matchId, 'request', '-', 'create', { count: reqs.length });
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
    await this.audit(matchId, 'family', requestId, 'enter', { count });
  }
  async closeMatch(matchId: string, physicalRemaining: number) {
    check(await this.sb.rpc('close_match', { p_match: matchId, p_physical: physicalRemaining }));
  }
  async logRecommendation(log: Omit<RecommendationLog, 'id' | 'created_at'>) {
    await this.sb.from('recommendation_logs').insert(log);
  }
  async exportAll() {
    return this.listMatches();
  }
}
