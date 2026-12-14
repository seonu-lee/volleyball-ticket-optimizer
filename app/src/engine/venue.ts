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
  frontRank: number; // 코트에 가까운 순서 (0이 가장 앞). 앞자리 요청 때 구역 우선순위
  center: 'high' | 'low' | 'none'; // 열 안에서 코트 중앙에 가까운 쪽 (번호 큰 쪽 / 작은 쪽 / 상관없음)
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
    // 담당자 확인 (2026-12-15): C1이 코트 바로 앞이라 가장 우선, S02가 S01보다 중앙에 가까움.
    // C1/S01은 번호 큰 쪽(배치도 왼쪽)이 코트 중앙 쪽, S02는 구역 자체가 중앙이라 상관없음
    { id: 'C1', aliases: ['C01'], align: 'L', verified: true, frontRank: 0, center: 'high' },
    { id: 'S02', aliases: ['S2'], align: 'R', verified: true, frontRank: 1, center: 'none' },
    { id: 'S01', aliases: ['S1'], align: 'R', verified: true, frontRank: 2, center: 'high' },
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

/** 앞자리 정도: (구역 우선순위, 열) → 작을수록 앞 */
export function frontKey(venue: Venue, section: string, row: number): number {
  return (getSection(venue, section)?.frontRank ?? 9) * 100 + row;
}

/** 중앙 정도: 구역 안에서 코트 중앙 쪽으로 가장 끝인 칸으로부터 몇 칸 떨어졌는지 (0이 가장 중앙).
 *  열마다 좌석 수와 정렬이 달라서 번호가 아니라 칸 위치(colOf)로 비교한다 */
export function centerDist(venue: Venue, section: string, row: number, start: number, end: number): number {
  const sec = getSection(venue, section);
  if (!sec || sec.center === 'none') return 0;
  const rows = venue.rows.filter((r) => r.section === section);
  // 중앙 쪽 끝 번호: 'high'면 각 열의 가장 큰 번호, 'low'면 1번
  const edgeCols = rows.map((r) => colOf(venue, section, r.row, sec.center === 'high' ? r.seats : 1));
  const cs = [colOf(venue, section, row, start), colOf(venue, section, row, end)];
  // 중앙 쪽 방향 = 끝 칸들이 놓인 쪽
  const toward = Math.sign(edgeCols.reduce((a, b) => a + b, 0) / edgeCols.length - colOf(venue, section, row, sec.center === 'high' ? 1 : (getRow(venue, section, row)?.seats ?? 1)));
  const extreme = toward < 0 ? Math.min(...edgeCols) : Math.max(...edgeCols);
  const nearest = toward < 0 ? Math.min(...cs) : Math.max(...cs);
  return Math.abs(nearest - extreme);
}
