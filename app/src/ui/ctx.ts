import type { Repo } from '../data/repo';
import type { MatchData } from '../data/types';
import type { Venue } from '../engine/venue';

export interface Ctx {
  venue: Venue;
  repo: Repo;
  data: MatchData;
  refresh: () => Promise<void>;
  toast: (msg: string) => void;
  run: (fn: () => Promise<void>, ok?: string) => Promise<void>;
}

export const nameOf = (d: MatchData, personnelId: string) => d.personnel.find((p) => p.id === personnelId);
export const fmtGroups = (g: number[] | null | undefined) => (g && g.length ? g.join('+') : '-');
export const parseGroups = (s: string) =>
  s
    .split(/[+,\s]+/)
    .map((x) => Number(x))
    .filter((x) => Number.isInteger(x) && x > 0);
