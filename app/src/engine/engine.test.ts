import { describe, it, expect } from 'vitest';
import { DEFAULT_VENUE as V, colOf, type Venue } from './venue';
import { parseSeatText, formatSeats, parseComposition, type SeatRef } from './parser';
import { buildBlocks } from './blocks';
import { recommend, packPending } from './recommend';
import { parseQuickLines } from '../data/roster';

const seats = (text: string) => parseSeatText(text, V).seats;
const blocksOf = (text: string) => buildBlocks(V, seats(text));

describe('좌석 텍스트 파서', () => {
  it('범위 입력을 개별 좌석으로 분해한다', () => {
    const r = parseSeatText('C1 9열 1-10\nC1 10열 1-10\nS01 5열 1-10\nS01 6열 1-10', V);
    expect(r.errors).toEqual([]);
    expect(r.seats).toHaveLength(40);
  });
  it('티켓 표기와 여러 범위, 별칭을 읽는다', () => {
    const r = parseSeatText('응원존 1층 C1구역 8열 2번\nS1 5열 1-3, 7, 9~10\ns2 1열 4 5', V);
    expect(r.errors).toEqual([]);
    expect(r.seats).toHaveLength(1 + 6 + 2);
    expect(r.seats.some((s) => s.section === 'S01' && s.num === 9)).toBe(true);
    expect(r.seats.some((s) => s.section === 'S02')).toBe(true);
  });
  it('잘못된 입력을 걸러낸다', () => {
    const r = parseSeatText('C1 1열 1-5\nX9 1열 1\nC1 11열 1\n아무말\nC1 3열 5-2', V);
    expect(r.seats).toHaveLength(0);
    expect(r.errors).toHaveLength(5); // 1열은 3석까지라 1-5도 오류
  });
  it('이미 등록된 좌석과 입력 안 중복을 잡는다', () => {
    const r = parseSeatText('C1 5열 1-5\nC1 5열 3-6', V, new Set(['C1-5-1']));
    expect(r.errors.map((e) => e.message)).toContain('이미 등록된 좌석: C1 5열 1번');
    expect(r.warnings).toHaveLength(3);
    expect(r.seats).toHaveLength(5); // 2,3,4,5,6
  });
  it('좌석 목록을 다시 텍스트로 묶는다', () => {
    expect(formatSeats(seats('C1 5열 1-4, 7'))).toBe('C1 5열 1-4, 7');
  });
  it('비고에서 일행 구성을 읽는다', () => {
    expect(parseComposition('9+8+7 연석', 24)).toEqual([9, 8, 7]);
    expect(parseComposition('4 + 2명', 6)).toEqual([4, 2]);
    expect(parseComposition('', 6)).toBeNull();
  });
});

describe('좌석 구조', () => {
  it('C1은 같은 번호가 앞뒤가 아니다: 5열 1번 바로 뒤는 6열 3번', () => {
    expect(colOf(V, 'C1', 5, 1)).toBe(colOf(V, 'C1', 6, 3));
  });
  it('S02는 같은 번호가 바로 앞뒤다', () => {
    expect(colOf(V, 'S02', 1, 5)).toBe(colOf(V, 'S02', 2, 5));
  });
  it('보유 티켓이 끊기면 블록도 끊긴다', () => {
    const b = blocksOf('C1 6열 3-9, 12-14');
    expect(b.map((x) => x.len)).toEqual([7, 3]);
  });
  it('통로로 끊긴 좌석은 연석으로 보지 않는다', () => {
    const v: Venue = { ...V, rows: V.rows.map((r) => (r.section === 'C1' && r.row === 6 ? { ...r, breaks: [8] } : r)) };
    const b = buildBlocks(v, parseSeatText('C1 6열 5-11', v).seats);
    expect(b.map((x) => x.len)).toEqual([4, 3]);
  });
});

describe('연석 추천', () => {
  // 설계 문서 6-3 예시: 블록 6/4/3/2, 4+2 도착, 미도착 5명/3명
  const example = 'C1 9열 1-6\nC1 7열 1-4\nS01 3열 1-3\nS02 4열 1-2';

  it('4+2: 딱 맞는 블록에 앉혀서 미도착 5명/3명도 연석으로 남긴다', () => {
    const r = recommend(V, blocksOf(example), { groups: [4, 2], condition: 'A' }, [5, 3]);
    expect(r.status).toBe('OK');
    const best = r.candidates[0];
    expect(best.contiguous).toBe(true);
    expect(best.pending.people).toBe(8);
    expect(best.pieces.map((p) => p.end - p.start + 1).sort()).toEqual([2, 4]);
    expect(best.reasons.join(' ')).toContain('모두 연석 가능 유지');
  });

  it('5+3: 각 일행이 연석', () => {
    const r = recommend(V, blocksOf(example), { groups: [5, 3], condition: 'A' }, []);
    expect(r.status).toBe('OK');
    expect(r.candidates[0].contiguous).toBe(true);
  });

  it('6명 전체 연석(C)은 6석 블록에만 앉는다', () => {
    const r = recommend(V, blocksOf(example), { groups: [4, 2], condition: 'C' }, []);
    expect(r.status).toBe('OK');
    const p = r.candidates[0].pieces;
    expect(p).toHaveLength(1);
    expect(p[0].section === 'C1' && p[0].row === 9).toBe(true);
  });

  it('인접 선호(B)는 두 일행을 가까이 놓는다', () => {
    // C1 5열 1-4, C1 6열 1-2 (6열 1-2는 5열과 바로 앞뒤 아님), C1 6열 3-4는 5열 1-2 바로 뒤
    const b = blocksOf('C1 5열 1-4\nS02 4열 1-2\nC1 6열 3-4\nC1 6열 10-11');
    const r = recommend(V, b, { groups: [4, 2], condition: 'B' }, []);
    const two = r.candidates[0].pieces.find((p) => p.size === 2)!;
    expect(two.section).toBe('C1');
    expect(two.row).toBe(6);
    expect(two.start).toBe(3);
  });

  it('연석 블록이 없으면 최소 조각으로 나누고 추가발권 대안을 준다', () => {
    const r = recommend(V, blocksOf('C1 9열 1-4\nC1 9열 6-8\nS01 1열 1-2'), { groups: [6], condition: 'A' }, []);
    expect(r.status).toBe('SPLIT');
    expect(r.candidates[0].blockCount).toBe(2);
    expect(r.shortage?.cause).toBe('FRAGMENTATION');
    expect(r.shortage?.options[0].qty).toBe(6);
  });

  it('전체 수량이 부족하면 수요 초과로 표시하고 줄 수 있는 일행만 추천한다', () => {
    const r = recommend(V, blocksOf('C1 9열 1-4'), { groups: [4, 2], condition: 'A' }, []);
    expect(r.status).toBe('SHORTAGE');
    expect(r.shortage?.need).toBe(2);
    expect(r.candidates[0].unitSizes).toEqual([4]);
    expect(r.shortage?.options.map((o) => o.qty)).toEqual([2, 4]);
  });

  it('앞자리 요청: 같은 구역 안에서는 앞쪽 열을 우선한다', () => {
    const r = recommend(V, blocksOf('S02 4열 1-10\nS02 2열 1-5'), { groups: [4], condition: 'A', front: true }, []);
    expect(r.candidates[0].pieces[0].row).toBe(2);
  });

  it('앞자리 요청: 구역 우선순위는 C1 > S02 > S01', () => {
    const b = blocksOf('C1 4열 1-12\nS02 1열 1-17\nS01 1열 1-17');
    const r = recommend(V, b, { groups: [2], condition: 'A', front: true }, []);
    expect(r.candidates[0].pieces[0].section).toBe('C1');
    expect(r.candidates[0].reasons[0]).toContain('앞자리 우선');
  });

  it('앞자리 요청: 같은 구역에서 가장 앞 후보와 더 중앙인 후보를 모두 준다', () => {
    // S01은 번호 큰 쪽이 중앙. 1열(17석)보다 3열(19석)의 끝이 2칸 더 중앙 쪽으로 나와 있다
    const b = blocksOf('S01 1열 1-17\nS01 3열 1-19');
    const r = recommend(V, b, { groups: [2], condition: 'A', front: true }, []);
    const [first, second] = r.candidates;
    expect(first.pieces[0]).toMatchObject({ section: 'S01', row: 1, start: 16, end: 17 });
    expect(second.pieces[0]).toMatchObject({ section: 'S01', row: 3, start: 18, end: 19 });
    expect(second.reasons[0]).toContain('중앙 우선');
    expect(second.center).toBeLessThan(first.center);
  });

  it('랜덤 추가발권 좌석이 들어오면 블록에 합쳐져 다시 연석이 된다', () => {
    const before = recommend(V, blocksOf('C1 9열 1-4\nS01 1열 1-3'), { groups: [6], condition: 'A' }, []);
    expect(before.status).toBe('SPLIT');
    const after = recommend(V, blocksOf('C1 9열 1-4\nS01 1열 1-3\nS02 5열 10-15'), { groups: [6], condition: 'A' }, []);
    expect(after.status).toBe('OK');
    expect(after.candidates[0].pieces[0].section).toBe('S02');
  });
});

describe('명단 빠른 입력', () => {
  it('직책, 가족석, 비고를 생략할 수 있고 요청 없는 사람(0 0)도 명단에 남긴다', () => {
    const r = parseQuickLines('선수A 선수 6 4 4+2\n코치B 코치 4\n선수C 3 2\n이상한줄 선수\n선수D 선수 0 0');
    expect(r.rows).toEqual([
      { name: '선수A', role: '선수', cheer: 6, family: 4, note: '4+2', source: 'ROSTER' },
      { name: '코치B', role: '코치', cheer: 4, family: 0, note: '', source: 'ROSTER' },
      { name: '선수C', role: '', cheer: 3, family: 2, note: '', source: 'ROSTER' },
      { name: '선수D', role: '선수', cheer: 0, family: 0, note: '', source: 'ROSTER' },
    ]);
    expect(r.errors).toHaveLength(1);
  });
});

describe('미도착 수요 패킹', () => {
  it('큰 일행부터 딱 맞는 블록에 넣는다', () => {
    expect(packPending([6, 3], [5, 3]).people).toBe(8);
    expect(packPending([2, 4, 3], [5, 3]).people).toBe(3);
  });
});

export type { SeatRef };

describe('추가 방문: 기존 좌석 옆으로', () => {
  const b = blocksOf('C1 5열 5-10\nS01 5열 1');
  it('옵션이 없으면 남는 좌석이 적은 자리를 고른다', () => {
    const r = recommend(V, b, { groups: [1], condition: 'A' }, []);
    expect(r.candidates[0].pieces[0]).toMatchObject({ section: 'S01', row: 5, start: 1 });
  });
  it('옆으로를 고르면 이미 받은 좌석 바로 옆을 고른다', () => {
    const r = recommend(V, b, { groups: [1], condition: 'A', near: [{ section: 'C1', row: 5, start: 1, end: 4 }] }, []);
    expect(r.candidates[0].pieces[0]).toMatchObject({ section: 'C1', row: 5, start: 5, end: 5 });
    expect(r.candidates[0].reasons[0]).toBe('기존 좌석 바로 옆');
  });
});

describe('일행끼리 따로 (D)', () => {
  it('같은 열에서 일행끼리 바로 옆에 붙이지 않는다', () => {
    const b = blocksOf('C1 5열 1-6\nC1 7열 1-4');
    const a = recommend(V, b, { groups: [4, 2], condition: 'A' }, []);
    const d = recommend(V, b, { groups: [4, 2], condition: 'D' }, []);
    const adj = (c: (typeof d.candidates)[number]) => {
      const [x, y] = [c.pieces.find((p) => p.unit === 0)!, c.pieces.find((p) => p.unit === 1)!];
      return x.row === y.row && (x.end + 1 === y.start || y.end + 1 === x.start);
    };
    expect(a.candidates.some(adj)).toBe(true);
    expect(d.candidates.length).toBeGreaterThan(0);
    expect(d.candidates.some(adj)).toBe(false);
  });
  it('따로 앉을 자리가 없으면 안내한다', () => {
    const d = recommend(V, blocksOf('C1 5열 1-6'), { groups: [4, 2], condition: 'D' }, []);
    expect(d.candidates).toHaveLength(0);
    expect(d.shortage?.note).toContain('떨어져 앉을 수 있는 자리가 없습니다');
  });
});

describe('미리 확보한 좌석', () => {
  it('확보 좌석이 블록 가운데 있어도 그 자리를 1순위로 추천한다', () => {
    const b = blocksOf('C1 5열 1-10');
    const r = recommend(V, b, { groups: [4], condition: 'A', held: [{ section: 'C1', row: 5, start: 4, end: 7 }] }, []);
    expect(r.candidates[0].pieces[0]).toMatchObject({ section: 'C1', row: 5, start: 4, end: 7 });
    expect(r.candidates[0].reasons[0]).toBe('미리 확보한 좌석 4석 사용');
  });
});

describe('추가 방문: 떨어진 자리로', () => {
  it('이미 받은 좌석 바로 옆은 추천하지 않는다', () => {
    const b = blocksOf('C1 5열 5-10');
    const r = recommend(V, b, { groups: [1], condition: 'A', away: [{ section: 'C1', row: 5, start: 1, end: 4 }] }, []);
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(r.candidates.every((c) => !(c.pieces[0].row === 5 && c.pieces[0].start === 5))).toBe(true);
  });
});
