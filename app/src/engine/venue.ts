// 경기장 구조: 구역/열/좌석 수와 앞뒤 정렬 방식.
// 좌석 번호는 각 열의 오른쪽 끝이 1번이다.
// align L: 열들의 왼쪽 끝이 맞춰져 있다 (C1). 같은 번호가 앞뒤로 붙어 있지 않다.
// align R: 열들의 오른쪽 끝이 맞춰져 있다 (S01, S02). 같은 번호가 바로 앞뒤다.

export type Align = 'L' | 'R';

export interface RowSpec {
  section: string;
  row: number; // 1 = 맨 앞
  seats: number; // 좌석 번호 1..seats
  breaks?: number[]; // 통로: n번과 n+1번 사이가 끊긴 경우 n을 넣는다
}

export interface SectionSpec {
  id: string;
  aliases: string[];
  align: Align;
  verified: boolean; // 배치도로 인접 관계를 확인했는지
}

export interface Venue {
  name: string;
  sections: SectionSpec[];
  rows: RowSpec[];
}

const rowsOf = (section: string, counts: number[]): RowSpec[] =>
  counts.map((seats, i) => ({ section, row: i + 1, seats }));

// 담당자 제공 값 (2026-12-14), 배치도 카운트와 일치 확인
export const DEFAULT_VENUE: Venue = {
  name: '수원체육관 응원존',
  sections: [
    { id: 'C1', aliases: ['C01'], align: 'L', verified: true },
    { id: 'S01', aliases: ['S1'], align: 'R', verified: true },
    { id: 'S02', aliases: ['S2'], align: 'R', verified: true },
  ],
  rows: [
    ...rowsOf('C1', [3, 7, 10, 12, 15, 17, 18, 19, 20, 20]),
    ...rowsOf('S01', [17, 18, 19, 19, 20, 20, 21]),
    ...rowsOf('S02', [17, 18, 19, 19, 20]),
  ],
};

export function normalizeSection(venue: Venue, raw: string): string | null {
  const t = raw.trim().toUpperCase();
  for (const s of venue.sections) {
    if (s.id === t || s.aliases.includes(t)) return s.id;
  }
  return null;
}

export function getRow(venue: Venue, section: string, row: number): RowSpec | undefined {
  return venue.rows.find((r) => r.section === section && r.row === row);
}

export function getSection(venue: Venue, id: string): SectionSpec | undefined {
  return venue.sections.find((s) => s.id === id);
}

/** 같은 구역 안에서 비교 가능한 가로 위치(칸). 앞뒤 근접 계산에 쓴다. */
export function colOf(venue: Venue, section: string, row: number, num: number): number {
  const sec = getSection(venue, section);
  const r = getRow(venue, section, row);
  if (!sec || !r) return 0;
  // L: 왼쪽 끝 = 0. 번호는 오른쪽부터 → 칸 = seats - num
  // R: 오른쪽 끝 = 0. 칸 = -(num - 1)
  return sec.align === 'L' ? r.seats - num : -(num - 1);
}

/** 같은 열에서 a, a+1번이 붙어 있는지 */
export function isAdjacentInRow(venue: Venue, section: string, row: number, a: number): boolean {
  const r = getRow(venue, section, row);
  if (!r) return false;
  if (a < 1 || a + 1 > r.seats) return false;
  return !(r.breaks ?? []).includes(a);
}

export const totalSeats = (venue: Venue) => venue.rows.reduce((s, r) => s + r.seats, 0);
