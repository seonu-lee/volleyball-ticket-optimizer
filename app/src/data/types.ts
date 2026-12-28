// DB 테이블과 1:1로 맞춘 타입. Supabase 스키마(supabase/schema.sql)와 이름을 맞춘다.
import type { Condition } from '../engine/recommend';

export type TicketStatus = 'AVAILABLE' | 'HELD' | 'ALLOCATED' | 'BLOCKED' | 'RETURNED';
export type RequestStatus = 'EXPECTED' | 'ARRIVED' | 'ALLOCATED' | 'NO_SHOW' | 'CANCELLED';

export interface Match {
  id: string;
  match_date: string; // YYYY-MM-DD
  opponent: string;
  status: 'READY' | 'LIVE' | 'CLOSED';
  created_at: string;
}

export interface Ticket {
  id: string;
  match_id: string;
  section: string;
  row_no: number;
  seat_no: number;
  source: 'INITIAL' | 'EXTRA';
  extra_issue_id: string | null;
  status: TicketStatus;
  held_for?: string | null; // 미리 확보한 요청 (status HELD일 때)
}

export interface Personnel {
  id: string;
  name: string;
  role: string;
  seq: number; // 명단 순번
  active: boolean; // 현재 선수단 소속
}

/** 경기별 요청 숫자 입력 한 줄 */
export interface RequestNumbers {
  personnel_id: string;
  request_id: string | null;
  cheer: number;
  family: number;
  note: string;
}

export interface MatchRequest {
  id: string;
  match_id: string;
  personnel_id: string;
  cheer_requested: number; // 명단 응원석
  family_requested: number;
  note: string;
  source: 'ROSTER' | 'ONSITE';
  condition: Condition;
  front_requested: boolean;
  expected_groups: number[]; // 명단 기준 구성 (비고에서 추출, 없으면 [응원석])
  actual_groups: number[] | null; // 도착 시 확인한 구성
  status: RequestStatus;
  arrived_at: string | null;
  // 명단 외 추가 요청 (DL-048): 명단 숫자와 따로 기록해 같은 줄에서 처리
  extra_cheer?: number;
  extra_family?: number;
  extra_groups?: number[];
}

export interface RequestGroup {
  id: string;
  request_id: string;
  size: number;
  seq: number; // 구성 안 순서
}

export interface Allocation {
  id: string;
  match_id: string;
  group_id: string;
  ticket_id: string;
  allocated_at: string;
  cancelled_at: string | null;
}

export interface ExtraIssue {
  id: string;
  match_id: string;
  requested_qty: number;
  requested_blocks: string; // "6" 또는 "2+2"
  reason: 'DEMAND' | 'FRAGMENTATION';
  received_qty: number;
  requested_at: string;
  received_at: string | null;
}

export interface FamilyEntry {
  id: string;
  request_id: string;
  entered_count: number;
  entered_at: string;
}

export interface InventoryCount {
  match_id: string;
  physical_remaining: number;
  system_remaining: number;
  counted_at: string;
}

export interface RecommendationLog {
  id: string;
  match_id: string;
  request_id: string;
  status: string;
  candidates: unknown;
  chosen_rank: number | null;
  created_at: string;
}

export interface AuditLog {
  id: string;
  match_id: string | null;
  entity: string;
  entity_id: string;
  action: string;
  detail: unknown;
  at: string;
}

export interface MatchData {
  match: Match;
  tickets: Ticket[];
  personnel: Personnel[];
  requests: MatchRequest[];
  groups: RequestGroup[];
  allocations: Allocation[];
  extraIssues: ExtraIssue[];
  familyEntries: FamilyEntry[];
  inventoryCount: InventoryCount | null;
}

export interface NewRequest {
  name: string;
  role: string;
  cheer: number;
  family: number;
  note: string;
  source: 'ROSTER' | 'ONSITE';
  pending?: boolean; // 현장 경로지만 아직 도착 전 (예: 관계자의 추가 요청)
}
