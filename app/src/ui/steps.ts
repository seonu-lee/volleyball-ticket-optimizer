// 경기 진행 단계 (DL-052): 좌석 → 명단 → 미리 확보 → 최종 확인 → 배부 → 마감
import type { MatchData } from '../data/types';
import { cheerTarget, familyTarget } from '../data/selectors';

export const STEPS = ['좌석', '명단', '확보', '확인', '배부', '마감'] as const;
export const STEP_TITLES = ['좌석 등록', '명단 입력', '미리 확보', '최종 확인', '배부', '마감'] as const;
export const SECTIONS_ORDER = ['C1', 'S01', 'S02'];

/** 지금 해야 할 단계: 아직 안 끝난 첫 단계 */
export function deriveStep(d: MatchData): number {
  if (d.match.status === 'CLOSED') return 5;
  if (d.allocations.some((a) => !a.cancelled_at) || d.familyEntries.length > 0) return 4;
  if (d.tickets.length === 0) return 0;
  if (!d.requests.some((r) => cheerTarget(r) + familyTarget(r) > 0)) return 1;
  return 2;
}

/** 진행 표시줄에서 끝난 단계 */
export function doneSteps(d: MatchData, cur: number): boolean[] {
  return STEPS.map((_, i) => {
    if (i === 0) return d.tickets.length > 0;
    if (i === 1) return d.requests.some((r) => cheerTarget(r) + familyTarget(r) > 0);
    if (i === 5) return d.match.status === 'CLOSED';
    return i < cur;
  });
}

const key = (id: string) => `vto:step:${id}`;
export function savedStep(id: string): number | null {
  try {
    const v = localStorage.getItem(key(id));
    return v === null ? null : Number(v);
  } catch {
    return null;
  }
}
export function saveStep(id: string, step: number) {
  try { localStorage.setItem(key(id), String(step)); } catch { /* 저장소 없음 */ }
}
