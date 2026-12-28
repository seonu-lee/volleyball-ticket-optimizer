// 연석 추천 엔진
// 목표: 지금 온 일행에게 연석을 주되, 아직 안 온 일행이 연석으로 앉을 가능성을 최대한 남긴다.
// 방문 확률 데이터가 없으므로 명단의 미도착 일행은 모두 온다고 보고 평가한다 (DL-014).

import { type Venue, frontKey, centerDist } from './venue';
import { type Block, cutBlock, spanDistance } from './blocks';

export type Condition = 'A' | 'B' | 'C' | 'D';
// 일행끼리 자리 (DL-040). 각 일행은 항상 연석
// C 붙여서: 전체 인원 하나의 연석 / B 가깝게: 일행끼리 가까운 순 / A 상관없음(기본): 일행 간 거리는 보지 않음 / D 따로: 같은 열에서 바로 옆 금지

export interface PartyRequest {
  groups: number[]; // 예: [4, 2]
  condition: Condition;
  front?: boolean; // 앞자리 요청
  frontMaxRow?: number; // 앞자리로 볼 최대 열 (기본 3)
  near?: Span[]; // 추가 방문: 이미 받은 좌석 옆으로 붙이고 싶을 때 (DL-038)
  away?: Span[]; // 추가 방문: 이미 받은 좌석과 바로 붙지 않게 (DL-047)
  held?: Span[]; // 이 요청 몫으로 미리 확보한 좌석: 많이 쓰는 후보를 먼저 (DL-044)
}

/** 후보(또는 배치)가 미리 확보한 좌석을 몇 석 쓰는지 */
const heldOverlap = (ps: Span[], held: Span[]) => {
  let n = 0;
  for (const p of ps) for (const h of held)
    if (p.section === h.section && p.row === h.row) n += Math.max(0, Math.min(p.end, h.end) - Math.max(p.start, h.start) + 1);
  return n;
};

type Span = { section: string; row: number; start: number; end: number };
/** 이미 받은 좌석과의 최소 거리 (0 = 바로 옆) */
/** 다른 일행끼리 같은 열에서 바로 옆에 붙어 있는지 */
const touching = (venue: Venue, c: Candidate) =>
  c.pieces.some((a, i) => c.pieces.some((b, j) => j > i && a.unit !== b.unit && a.row === b.row && spanDistance(venue, a, b) === 0));

const nearDist = (venue: Venue, ps: Span[], near: Span[]) => {
  let d = Infinity;
  for (const p of ps) for (const q of near) d = Math.min(d, spanDistance(venue, p, q));
  return d;
};

export interface Piece {
  unit: number; // 몇 번째 연석 단위인지
  section: string;
  row: number;
  start: number;
  end: number;
  size: number;
}

export interface PendingFit {
  people: number; // 연석으로 앉을 수 있는 미도착 인원
  groups: number;
  totalPeople: number;
  totalGroups: number;
}

export interface Candidate {
  pieces: Piece[];
  unitSizes: number[];
  contiguous: boolean; // 모든 단위가 한 블록씩
  blockCount: number; // 전체 조각 수
  pending: PendingFit;
  proximity: number; // 단위끼리 거리 합 (B에서 사용)
  frontRow: number; // 평균 열
  front: number; // 앞자리 정도 (구역 순위*100 + 열, 인원 가중 평균). 작을수록 앞
  center: number; // 중앙 정도 (중앙 쪽 끝에서 떨어진 칸 수, 인원 가중 평균). 작을수록 중앙
  pick?: 'front' | 'center'; // 앞자리 요청 때 어떤 기준으로 뽑힌 후보인지
  waste: number; // 고른 블록에서 남는 자투리 합
  fragmentation: number; // 남는 블록 길이 제곱합 (클수록 큰 블록이 남음)
  near?: number; // 이미 받은 좌석과의 거리 (near 요청 때만)
  heldUsed?: number; // 미리 확보한 좌석 사용 수 (held 요청 때만)
  reasons: string[];
}

export interface ExtraOption {
  label: string;
  qty: number;
  blocks: number[];
}

export interface RecommendResult {
  status: 'OK' | 'SPLIT' | 'SHORTAGE';
  candidates: Candidate[];
  shortage?: {
    cause: 'DEMAND' | 'FRAGMENTATION';
    need: number; // 수요 초과일 때 부족 장수
    options: ExtraOption[];
    note: string;
  };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** 남은 블록에 미도착 일행을 연석으로 넣어본다 (큰 일행부터, 딱 맞는 블록 우선) */
export function packPending(blockLens: number[], pending: number[]): PendingFit {
  const bins = [...blockLens].sort((a, b) => a - b);
  const items = [...pending].sort((a, b) => b - a);
  let people = 0;
  let groups = 0;
  for (const it of items) {
    let best = -1;
    for (let i = 0; i < bins.length; i++) {
      if (bins[i] >= it && (best < 0 || bins[i] < bins[best])) best = i;
    }
    if (best >= 0) {
      bins[best] -= it;
      people += it;
      groups++;
    }
  }
  return { people, groups, totalPeople: sum(pending), totalGroups: pending.length };
}

interface Option {
  block: Block;
  from: number;
  to: number;
}

function placementsFor(blocks: Block[], n: number, req: PartyRequest, useFront: boolean, venue?: Venue): Option[] {
  const maxRow = req.frontMaxRow ?? 3;
  const opts: Option[] = [];
  for (const b of blocks) {
    if (b.len < n) continue;
    if (useFront && !venue && b.row > maxRow) continue; // 구역 정보가 없을 때만 열 번호로 거른다
    opts.push({ block: b, from: b.start, to: b.start + n - 1 });
    if (b.len > n) opts.push({ block: b, from: b.end - n + 1, to: b.end });
    // 확보 좌석이 블록 가운데 있으면 양 끝 후보만으로는 못 맞춘다: 확보 좌석에 맞춘 자리도 넣는다
    for (const h of req.held ?? []) {
      if (h.section !== b.section || h.row !== b.row) continue;
      for (const from of [h.start, h.end - n + 1])
        if (from > b.start && from + n - 1 < b.end) opts.push({ block: b, from, to: from + n - 1 });
    }
  }
  if (useFront && venue) {
    // 앞자리 요청: 앞쪽(구역 순위, 열)과 중앙 쪽 자리를 먼저 본다
    const f = (o: Option) => frontKey(venue, o.block.section, o.block.row);
    const c = (o: Option) => centerDist(venue, o.block.section, o.block.row, o.from, o.to);
    opts.sort((x, y) => f(x) - f(y) || c(x) - c(y));
    return opts;
  }
  if (req.held?.length) {
    const h = (o: Option) => heldOverlap([{ section: o.block.section, row: o.block.row, start: o.from, end: o.to }], req.held!);
    opts.sort((x, y) => h(y) - h(x));
    return opts;
  }
  if (req.near?.length && venue) {
    // 이미 받은 좌석과 가까운 자리를 먼저 본다
    const d = (o: Option) => nearDist(venue, [{ section: o.block.section, row: o.block.row, start: o.from, end: o.to }], req.near!);
    opts.sort((x, y) => d(x) - d(y));
    return opts;
  }
  // 가지치기용 1차 정렬: 딱 맞는 블록, 앞쪽 열
  opts.sort((x, y) => x.block.len - n - (y.block.len - n) || x.block.row - y.block.row);
  return opts;
}

function applyCut(blocks: Block[], o: Option): Block[] {
  return blocks.flatMap((b) => (b.id === o.block.id && b.section === o.block.section ? cutBlock(b, o.from, o.to) : [b]));
}

function evaluate(
  venue: Venue,
  pieces: Piece[],
  unitSizes: number[],
  remaining: Block[],
  pending: number[],
  waste: number,
): Candidate {
  const units = unitSizes.map((_, u) => pieces.filter((p) => p.unit === u));
  let proximity = 0;
  for (let i = 0; i < units.length; i++)
    for (let j = i + 1; j < units.length; j++) {
      let d = Infinity;
      for (const a of units[i]) for (const b of units[j]) d = Math.min(d, spanDistance(venue, a, b));
      proximity += d;
    }
  // 한 단위가 여러 조각이면 조각끼리 거리도 더한다
  let splitSpread = 0;
  for (const u of units)
    for (let i = 1; i < u.length; i++) splitSpread += spanDistance(venue, u[i - 1], u[i]);
  return {
    pieces,
    unitSizes,
    contiguous: units.every((u) => u.length === 1),
    blockCount: pieces.length,
    pending: packPending(
      remaining.map((b) => b.len),
      pending,
    ),
    proximity: proximity + splitSpread,
    frontRow: sum(pieces.map((p) => p.row * p.size)) / Math.max(1, sum(pieces.map((p) => p.size))),
    front: sum(pieces.map((p) => frontKey(venue, p.section, p.row) * p.size)) / Math.max(1, sum(pieces.map((p) => p.size))),
    center: sum(pieces.map((p) => centerDist(venue, p.section, p.row, p.start, p.end) * p.size)) / Math.max(1, sum(pieces.map((p) => p.size))),
    waste,
    fragmentation: sum(remaining.map((b) => b.len * b.len)),
    reasons: [],
  };
}

function compare(req: PartyRequest) {
  return (a: Candidate, b: Candidate) =>
    a.blockCount - b.blockCount ||
    (req.held?.length ? (b.heldUsed ?? 0) - (a.heldUsed ?? 0) : 0) ||
    (req.near?.length ? (a.near ?? 0) - (b.near ?? 0) : 0) ||
    b.pending.people - a.pending.people ||
    (req.condition === 'B' ? a.proximity - b.proximity : 0) ||
    (req.front ? a.frontRow - b.frontRow : 0) ||
    a.waste - b.waste ||
    b.fragmentation - a.fragmentation ||
    (req.condition === 'A' ? 0 : a.proximity - b.proximity);
}

const sig = (c: Candidate) =>
  c.pieces
    .map((p) => `${p.section}-${p.row}-${p.start}-${p.end}`)
    .sort()
    .join('|');

/** 모든 단위를 연석으로 놓는 조합 탐색 */
function searchContiguous(
  venue: Venue,
  blocks: Block[],
  units: number[],
  req: PartyRequest,
  pending: number[],
  useFront: boolean,
): Candidate[] {
  const order = units.map((n, i) => ({ n, i })).sort((a, b) => b.n - a.n);
  const out: Candidate[] = [];
  const K = 12;
  const LIMIT = 4000;
  const rec = (k: number, cur: Block[], pieces: Piece[], waste: number) => {
    if (out.length >= LIMIT) return;
    if (k === order.length) {
      out.push(evaluate(venue, pieces, units, cur, pending, waste));
      return;
    }
    const { n, i } = order[k];
    for (const o of placementsFor(cur, n, req, useFront, venue).slice(0, useFront ? 24 : K)) {
      rec(
        k + 1,
        applyCut(cur, o),
        [...pieces, { unit: i, section: o.block.section, row: o.block.row, start: o.from, end: o.to, size: n }],
        waste + o.block.len - n,
      );
    }
  };
  rec(0, blocks, [], 0);
  return out;
}

/** 연석이 안 되는 단위를 최소 조각으로 나누는 방법들 */
function splitOptions(venue: Venue, blocks: Block[], n: number): Option[][] {
  const pool = [...blocks].sort((a, b) => b.len - a.len).slice(0, 14);
  const res: { parts: Option[]; k: number; spread: number }[] = [];
  for (let k = 2; k <= 4 && res.length === 0; k++) {
    const combo = (start: number, chosen: Block[]) => {
      if (chosen.length === k) {
        if (sum(chosen.map((b) => b.len)) < n) return;
        const sorted = [...chosen].sort((a, b) => b.len - a.len);
        let left = n;
        const parts: Option[] = [];
        for (const b of sorted) {
          if (left <= 0) return; // 더 적은 조각으로 가능
          const take = Math.min(b.len, left);
          parts.push({ block: b, from: b.end - take + 1, to: b.end });
          left -= take;
        }
        let spread = 0;
        for (let i = 1; i < parts.length; i++) spread += spanDistance(venue, parts[0].block, parts[i].block);
        res.push({ parts, k, spread });
        return;
      }
      for (let i = start; i < pool.length; i++) combo(i + 1, [...chosen, pool[i]]);
    };
    combo(0, []);
  }
  res.sort((a, b) => a.spread - b.spread);
  return res.slice(0, 6).map((r) => r.parts);
}

/** 단위를 큰 것부터 하나씩: 연석이 되면 연석, 안 되면 분할 */
function greedyWithSplit(
  venue: Venue,
  blocks: Block[],
  units: number[],
  req: PartyRequest,
  pending: number[],
): Candidate[] {
  const order = units.map((n, i) => ({ n, i })).sort((a, b) => b.n - a.n);
  const results: Candidate[] = [];
  const run = (k: number, cur: Block[], pieces: Piece[], waste: number, branch: boolean) => {
    if (k === order.length) {
      results.push(evaluate(venue, pieces, units, cur, pending, waste));
      return;
    }
    const { n, i } = order[k];
    const opts = placementsFor(cur, n, req, false);
    if (opts.length) {
      // 연석 가능한 단위: 미도착 수요를 가장 많이 남기는 자리 1개
      let best: Option | null = null;
      let bestFit = -1;
      for (const o of opts.slice(0, 12)) {
        const f = packPending(
          applyCut(cur, o).map((b) => b.len),
          pending,
        ).people;
        if (f > bestFit) {
          bestFit = f;
          best = o;
        }
      }
      const o = best!;
      run(
        k + 1,
        applyCut(cur, o),
        [...pieces, { unit: i, section: o.block.section, row: o.block.row, start: o.from, end: o.to, size: n }],
        waste + o.block.len - n,
        branch,
      );
      return;
    }
    const splits = splitOptions(venue, cur, n);
    for (const parts of branch ? splits.slice(0, 3) : splits.slice(0, 1)) {
      let nb = cur;
      const np = [...pieces];
      for (const p of parts) {
        nb = applyCut(nb, p);
        np.push({ unit: i, section: p.block.section, row: p.block.row, start: p.from, end: p.to, size: p.to - p.from + 1 });
      }
      run(k + 1, nb, np, waste, false);
    }
  };
  run(0, blocks, [], 0, true);
  return results;
}

function describe(c: Candidate, req: PartyRequest): string[] {
  const r: string[] = [];
  c.unitSizes.forEach((n, u) => {
    const ps = c.pieces.filter((p) => p.unit === u);
    const where = ps
      .map((p) => `${p.section} ${p.row}열 ${p.start === p.end ? p.start : `${p.start}-${p.end}`}번`)
      .join(' + ');
    r.push(ps.length === 1 ? `${n}명 → ${where}` : `${n}명 → ${ps.length}곳 분할 (${ps.map((p) => p.size).join('+')}): ${where}`);
  });
  const pf = c.pending;
  if (pf.totalGroups > 0) {
    r.push(
      pf.groups === pf.totalGroups
        ? `미도착 ${pf.totalGroups}팀(${pf.totalPeople}명) 모두 연석 가능 유지`
        : `미도착 ${pf.totalGroups}팀 중 ${pf.groups}팀(${pf.people}/${pf.totalPeople}명) 연석 가능`,
    );
  }
  if (req.condition === 'D' && c.unitSizes.length > 1) r.push('일행끼리 붙지 않게 따로 배치');
  if (req.condition === 'B' && c.unitSizes.length > 1) {
    r.push(c.proximity <= 2 ? '일행 간 바로 옆 또는 앞뒤 배치' : `일행 간 거리 점수 ${c.proximity}`);
  }
  if (req.front) {
    const head = c.pick === 'center' ? '중앙 우선' : c.pick === 'front' ? '앞자리 우선' : '';
    const rows = [...new Set(c.pieces.map((p) => `${p.section} ${p.row}열`))].join(', ');
    r.unshift(`${head ? head + ': ' : ''}${rows}, 중앙 쪽 끝에서 ${Math.round(c.center)}칸`);
  }
  if (c.waste === 0 && c.contiguous) r.push('블록 크기와 인원이 일치해 남는 좌석 없음');
  if (req.held?.length && c.heldUsed) r.unshift(`미리 확보한 좌석 ${c.heldUsed}석 사용`);
  if (req.near?.length && c.near !== undefined)
    r.unshift(c.near === 0 ? '기존 좌석 바로 옆' : c.near <= 2 ? '기존 좌석 바로 앞뒤' : `기존 좌석과 거리 점수 ${c.near}`);
  return r;
}

export function recommend(
  venue: Venue,
  blocks: Block[],
  req: PartyRequest,
  pending: number[],
  top = 3,
): RecommendResult {
  const units = req.condition === 'C' ? [sum(req.groups)] : req.groups.filter((g) => g > 0);
  const need = sum(units);
  const available = sum(blocks.map((b) => b.len));
  const finish = (cands: Candidate[]) => {
    const seen = new Set<string>();
    if (req.near?.length) for (const c of cands) c.near = nearDist(venue, c.pieces, req.near);
    if (req.held?.length) for (const c of cands) c.heldUsed = heldOverlap(c.pieces, req.held);
    if (req.condition === 'D') cands = cands.filter((c) => !touching(venue, c));
    if (req.away?.length) cands = cands.filter((c) => nearDist(venue, c.pieces, req.away!) > 0);
    return cands
      .sort(compare(req))
      .filter((c) => {
        const s = sig(c);
        if (seen.has(s)) return false;
        seen.add(s);
        return true;
      })
      .slice(0, top)
      .map((c) => ({ ...c, reasons: describe(c, req) }));
  };

  // 1) 전체 수량 부족: 지금 줄 수 있는 단위만 추천 + 추가발권 안내
  if (available < need) {
    const short = need - available;
    const fit: number[] = [];
    let acc = 0;
    for (const n of [...units].sort((a, b) => b - a)) if (acc + n <= available) (fit.push(n), (acc += n));
    const largest = Math.max(...units);
    const options: ExtraOption[] = [{ label: `부족분 ${short}장만 요청 (기존 좌석과 떨어질 수 있음)`, qty: short, blocks: [short] }];
    if (largest > short)
      options.push({ label: `${largest}명 일행 전체를 ${largest}연석으로 요청 (기존 좌석은 다른 일행 배정)`, qty: largest, blocks: [largest] });
    const partial = fit.length ? recommend(venue, blocks, { ...req, groups: fit, condition: req.condition === 'C' ? 'A' : req.condition }, pending, top) : null;
    return {
      status: 'SHORTAGE',
      candidates: partial?.candidates ?? [],
      shortage: {
        cause: 'DEMAND',
        need: short,
        options,
        note: `배부 가능 ${available}석 < 필요 ${need}석 (수요 초과, ${short}장 부족)`,
      },
    };
  }

  // 2) 앞자리 요청이면 앞쪽 열에서 먼저 찾는다
  let cands: Candidate[] = [];
  const apart = (xs: Candidate[]) =>
    xs.filter((c) => (req.condition !== 'D' || !touching(venue, c)) && (!req.away?.length || nearDist(venue, c.pieces, req.away) > 0));
  if (req.front) cands = apart(searchContiguous(venue, blocks, units, req, pending, true));
  if (!cands.length) cands = apart(searchContiguous(venue, blocks, units, req, pending, false));
  if (cands.length && req.front) {
    // 앞자리 요청: 같은 구역에서 "가장 앞" 후보와 "가장 중앙" 후보를 모두 보여준다
    const byFront = [...cands].sort(
      (a, b) => a.blockCount - b.blockCount || a.front - b.front || a.center - b.center || b.pending.people - a.pending.people || a.waste - b.waste,
    );
    const best = byFront[0];
    const sec = best.pieces[0].section;
    const maxRow = req.frontMaxRow ?? 3;
    const byCenter = cands
      .filter((x) => x.blockCount === best.blockCount && x.pieces.every((p) => p.section === sec && p.row <= Math.max(maxRow, best.frontRow)))
      .sort((a, b) => a.center - b.center || a.front - b.front || b.pending.people - a.pending.people || a.waste - b.waste);
    const seen = new Set<string>();
    const picks: Candidate[] = [];
    const add = (x: Candidate | undefined, pick?: 'front' | 'center') => {
      if (!x || seen.has(sig(x)) || picks.length >= top) return;
      seen.add(sig(x));
      picks.push({ ...x, pick });
    };
    add(best, 'front');
    add(byCenter.find((x) => !seen.has(sig(x)) && x.center < best.center), 'center');
    for (const x of byFront) add(x);
    const out = picks.map((c) => ({ ...c, reasons: describe(c, req) }));
    return { status: 'OK', candidates: out };
  }
  if (cands.length) {
    const out = finish(cands);
    if (req.front && out.length && out[0].frontRow > (req.frontMaxRow ?? 3)) out[0].reasons.push('앞쪽 열에 연석이 없어 다른 열로 추천');
    return { status: 'OK', candidates: out };
  }

  // 3) 연석 불가: 분할 대안 + 연석 블록 추가발권 대안
  const split = finish(greedyWithSplit(venue, blocks, units, req, pending));
  const biggest = Math.max(...units);
  if (req.condition === 'D' && !split.length)
    return {
      status: 'SPLIT',
      candidates: [],
      shortage: { cause: 'FRAGMENTATION', need: 0, options: [], note: '일행끼리 떨어져 앉을 수 있는 자리가 없습니다. 다른 연석 조건을 선택하세요' },
    };
  return {
    status: 'SPLIT',
    candidates: split,
    shortage: {
      cause: 'FRAGMENTATION',
      need: 0,
      options: [{ label: `분할 없이 앉히려면 ${biggest}연석 블록 추가 요청 (현재 빈 좌석은 다른 일행 배정)`, qty: biggest, blocks: [biggest] }],
      note: `배부 가능 좌석은 ${available}석으로 충분하나 ${biggest}명 연석 블록 없음 (파편화)`,
    },
  };
}
