// 좌석 텍스트 파서
// 지원 형식 (한 줄에 한 열):
//   C1 1열 1-10
//   C1구역 8열 2번
//   응원존 1층 C1구역 8열 2번
//   S01 5열 1-3, 7, 9~10
//   S1 2열 5 6 7

import { type Venue, normalizeSection, getRow } from './venue';

export interface SeatRef {
  section: string;
  row: number;
  num: number;
}

export const seatKey = (s: SeatRef) => `${s.section}-${s.row}-${s.num}`;

export interface ParseIssue {
  line: number; // 1부터
  text: string;
  message: string;
}

export interface ParseResult {
  seats: SeatRef[];
  errors: ParseIssue[]; // 등록 불가
  warnings: ParseIssue[]; // 등록은 되지만 확인 필요 (입력 안 중복 등)
}

const LINE_RE = /([A-Za-z]+\s*\d+)\s*(?:구역)?\s*(\d+)\s*열\s*(.*)$/;

export function parseSeatText(text: string, venue: Venue, existing: Set<string> = new Set()): ParseResult {
  const seats: SeatRef[] = [];
  const errors: ParseIssue[] = [];
  const warnings: ParseIssue[] = [];
  const seen = new Set<string>();

  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = idx + 1;
    const t = raw.trim();
    if (!t) return;
    const issue = (message: string) => ({ line, text: t, message });

    const m = t.match(LINE_RE);
    if (!m) {
      errors.push(issue('형식을 알 수 없음. 예: C1 1열 1-10'));
      return;
    }
    const section = normalizeSection(venue, m[1].replace(/\s+/g, ''));
    if (!section) {
      errors.push(issue(`없는 구역: ${m[1]}`));
      return;
    }
    const row = Number(m[2]);
    const spec = getRow(venue, section, row);
    if (!spec) {
      errors.push(issue(`${section}에 ${row}열이 없음`));
      return;
    }
    const rest = m[3].replace(/번/g, ' ').trim();
    if (!rest) {
      errors.push(issue('좌석 번호가 없음'));
      return;
    }
    const tokens = rest.split(/[,\s]+/).filter(Boolean);
    for (const tok of tokens) {
      const r = tok.match(/^(\d+)(?:\s*[-~]\s*(\d+))?$/);
      if (!r) {
        errors.push(issue(`번호를 읽을 수 없음: ${tok}`));
        continue;
      }
      const a = Number(r[1]);
      const b = r[2] ? Number(r[2]) : a;
      if (b < a) {
        errors.push(issue(`범위가 거꾸로임: ${tok}`));
        continue;
      }
      if (a < 1 || b > spec.seats) {
        errors.push(issue(`${section} ${row}열은 1~${spec.seats}번까지임: ${tok}`));
        continue;
      }
      for (let n = a; n <= b; n++) {
        const s = { section, row, num: n };
        const k = seatKey(s);
        if (existing.has(k)) {
          errors.push(issue(`이미 등록된 좌석: ${section} ${row}열 ${n}번`));
          continue;
        }
        if (seen.has(k)) {
          warnings.push(issue(`입력 안에서 중복: ${section} ${row}열 ${n}번 (한 번만 등록)`));
          continue;
        }
        seen.add(k);
        seats.push(s);
      }
    }
  });

  seats.sort((x, y) => x.section.localeCompare(y.section) || x.row - y.row || x.num - y.num);
  return { seats, errors, warnings };
}

/** 좌석 목록을 다시 "C1 5열 1-4, 7" 형태 텍스트로 묶는다 */
export function formatSeats(seats: SeatRef[]): string {
  const byRow = new Map<string, number[]>();
  for (const s of seats) {
    const k = `${s.section} ${s.row}열`;
    byRow.set(k, [...(byRow.get(k) ?? []), s.num]);
  }
  const out: string[] = [];
  for (const [k, nums] of byRow) {
    nums.sort((a, b) => a - b);
    const parts: string[] = [];
    let i = 0;
    while (i < nums.length) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      parts.push(i === j ? `${nums[i]}` : `${nums[i]}-${nums[j]}`);
      i = j + 1;
    }
    out.push(`${k} ${parts.join(', ')}`);
  }
  return out.join('\n');
}

/** 명단 비고에서 일행 구성 추출: "9+8+7", "4+2명" → [9,8,7] */
export function parseComposition(note: string | undefined, total: number): number[] | null {
  if (!note) return null;
  const m = note.match(/(\d+(?:\s*\+\s*\d+)+)/);
  if (!m) return null;
  const parts = m[1].split('+').map((x) => Number(x.trim())).filter((x) => x > 0);
  if (parts.length < 2) return null;
  // 합이 응원석 수와 달라도 비고 값을 그대로 돌려준다. 불일치 표시는 화면에서 한다.
  void total;
  return parts;
}
