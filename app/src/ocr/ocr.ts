// 명단 사진 숫자 인식 (브라우저용). ocr/pipeline.py와 같은 계산을 TypeScript로 옮긴 것.
// 1) 네 모서리로 원근 보정 2) 실제 표 선으로 줄/칸 맞춤 3) 칸 숫자 분류 4) 합계/확신도 검증

export interface Gray {
  w: number;
  h: number;
  d: Float32Array; // 0~255
}
export type Pt = [number, number];

export const W = 1000; // 좌표계: 가족석 오른쪽 끝 x=1000
export const RIGHT = 1180; // 모서리 ②③이 놓이는 x (TOTAL 칸 오른쪽 끝)
export const H = 1280; // 1~32번 줄 (32줄 기준 정면 높이)
export const MARGIN = 160;
export const OUT_W = 1350;
const DIG_W = 16;
const DIG_H = 24;

export type ColName = 'seq' | 'cheer' | 'family' | 'total';
// 정면 기준 세로선 위치 (12/12 명단에서 측정)
export const COL_X: Record<ColName, [number, number]> = {
  seq: [0, 80],
  cheer: [598, 795],
  family: [795, 990],
  total: [990, 1180],
};

// ---------------------------------------------------------------- 원근 보정
/** 4점 대응으로 3x3 호모그래피 (from → to) */
export function homography(from: Pt[], to: Pt[]): number[] {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i];
    const [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  // 가우스 소거
  const n = 8;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const hm = b.map((v, i) => v / A[i][i]);
  return [...hm, 1];
}

export const applyH = (m: number[], x: number, y: number): Pt => {
  const z = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / z, (m[3] * x + m[4] * y + m[5]) / z];
};

const canon = (): Pt[] => [
  [0, MARGIN],
  [RIGHT, MARGIN],
  [RIGHT, MARGIN + H],
  [0, MARGIN + H],
];

/** 사진 → 정면 표. 사진 밖은 가장자리 픽셀을 늘려 채우고, mask에 사진 안(1)/밖(0)을 기록 */
export function rectify(src: Gray, corners: Pt[]): { img: Gray; mask: Uint8Array } {
  const inv = homography(canon(), corners); // 정면 좌표 → 사진 좌표
  const ow = OUT_W;
  const oh = H + 2 * MARGIN;
  const d = new Float32Array(ow * oh);
  const mask = new Uint8Array(ow * oh);
  const { w, h } = src;
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const z = inv[6] * x + inv[7] * y + inv[8];
      const sx = (inv[0] * x + inv[1] * y + inv[2]) / z;
      const sy = (inv[3] * x + inv[4] * y + inv[5]) / z;
      const i = y * ow + x;
      mask[i] = sx >= 0 && sy >= 0 && sx <= w - 1 && sy <= h - 1 ? 1 : 0;
      const cx = Math.min(Math.max(sx, 0), w - 1);
      const cy = Math.min(Math.max(sy, 0), h - 1);
      const x0 = Math.floor(cx);
      const y0 = Math.floor(cy);
      const x1 = Math.min(x0 + 1, w - 1);
      const y1 = Math.min(y0 + 1, h - 1);
      const fx = cx - x0;
      const fy = cy - y0;
      const a = src.d[y0 * w + x0];
      const b = src.d[y0 * w + x1];
      const c = src.d[y1 * w + x0];
      const e = src.d[y1 * w + x1];
      d[i] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
    }
  }
  return { img: { w: ow, h: oh, d }, mask };
}

// ---------------------------------------------------------------- 선 찾기
/** 적응형 이진화 (주변 31x31 평균 - 12보다 어두우면 1) */
function binary(g: Gray, block = 31, C = 12): Uint8Array {
  const { w, h, d } = g;
  const S = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += d[y * w + x];
      S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + row;
    }
  }
  const r = block >> 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const sum = S[y1 * (w + 1) + x1] - S[y0 * (w + 1) + x1] - S[y1 * (w + 1) + x0] + S[y0 * (w + 1) + x0];
      const mean = sum / ((y1 - y0) * (x1 - x0));
      out[y * w + x] = d[y * w + x] <= mean - C ? 1 : 0;
    }
  }
  return out;
}

/** 가로(또는 세로)로 L칸 이상 이어진 픽셀만 남김 (선 모양 열림 연산) */
function runs(b: Uint8Array, w: number, h: number, L: number, horizontal: boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  const outer = horizontal ? h : w;
  const inner = horizontal ? w : h;
  for (let o = 0; o < outer; o++) {
    let start = -1;
    for (let i = 0; i <= inner; i++) {
      const idx = horizontal ? o * w + i : i * w + o;
      const on = i < inner && b[idx] === 1;
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        if (i - start >= L) for (let k = start; k < i; k++) out[horizontal ? o * w + k : k * w + o] = 1;
        start = -1;
      }
    }
  }
  return out;
}

function groups(idx: number[], gap = 4): number[] {
  const out: number[][] = [];
  for (const i of idx) {
    const last = out[out.length - 1];
    if (last && i - last[last.length - 1] <= gap) last.push(i);
    else out.push([i]);
  }
  return out.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
}

export interface RowInfo {
  ok: boolean;
  reason?: string;
  pitch: number;
  maxResid: number;
}

/** 표의 마지막 가로선을 마지막 줄 아래로 보고 위로 rows칸을 센다 */
export function findRows(bin: Uint8Array, w: number, h: number, rows: number): { bounds: number[]; info: RowInfo } {
  const hl = runs(bin, w, h, 60, true);
  const prof: number[] = [];
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = 600; x < 990; x++) s += hl[y * w + x];
    prof.push(s);
  }
  const lines = groups(prof.map((v, y) => (v > 0.35 * 390 ? y : -1)).filter((y) => y >= 0));
  const exp = H / rows;
  const fallback = Array.from({ length: rows + 1 }, (_, k) => MARGIN + (k * H) / rows);
  if (lines.length < 10) return { bounds: fallback, info: { ok: false, reason: '표의 가로선을 찾지 못했습니다', pitch: exp, maxResid: 0 } };
  const diffs = lines.slice(1).map((v, i) => v - lines[i]).filter((v) => v > 0.6 * exp && v < 1.4 * exp).sort((a, b) => a - b);
  const d = diffs.length ? diffs[Math.floor(diffs.length / 2)] : exp;
  const runsL: number[][] = [];
  let cur = [lines[0]];
  for (const y of lines.slice(1)) {
    const g = y - cur[cur.length - 1];
    if (Math.abs(g - d) < 0.3 * d || Math.abs(g - 2 * d) < 0.3 * d) cur.push(y);
    else {
      runsL.push(cur);
      cur = [y];
    }
  }
  runsL.push(cur);
  const run = runsL.reduce((a, b) => (b[b.length - 1] - b[0] > a[a.length - 1] - a[0] ? b : a));
  const last = run[run.length - 1];
  const ks: number[] = [];
  const ys: number[] = [];
  for (const y of run) {
    const k = rows - Math.round((last - y) / d);
    if (k >= 0 && k <= rows) {
      ks.push(k);
      ys.push(y);
    }
  }
  // 최소제곱 y = a + dd*k
  const n = ks.length;
  const mk = ks.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (ks[i] - mk) * (ys[i] - my);
    sxx += (ks[i] - mk) ** 2;
  }
  const dd = sxx ? sxy / sxx : d;
  const a = my - dd * mk;
  const bounds = Array.from({ length: rows + 1 }, (_, k) => a + dd * k);
  const maxResid = Math.max(...ys.map((y, i) => Math.abs(y - (a + dd * ks[i]))));
  const topOk = ks.includes(0);
  const ok = topOk && maxResid < 0.25 * dd;
  return {
    bounds,
    info: { ok, pitch: dd, maxResid, reason: ok ? undefined : topOk ? '줄 간격이 고르지 않습니다' : '첫 줄 위치가 맞지 않습니다' },
  };
}

export function findCols(bin: Uint8Array, w: number, h: number): Record<ColName, [number, number]> {
  const vl = runs(bin, w, h, 60, false);
  const prof: number[] = new Array(w).fill(0);
  for (let y = MARGIN; y < MARGIN + H; y++) for (let x = 0; x < w; x++) prof[x] += vl[y * w + x];
  const xs = groups(prof.map((v, x) => (v > 150 ? x : -1)).filter((x) => x >= 0));
  const snap = (e: number) => {
    if (!xs.length) return e;
    const best = xs.reduce((p, x) => (Math.abs(x - e) < Math.abs(p - e) ? x : p));
    return Math.abs(best - e) < 40 ? best : e;
  };
  const out = {} as Record<ColName, [number, number]>;
  for (const k of Object.keys(COL_X) as ColName[]) {
    const [a, b] = COL_X[k];
    out[k] = [k === 'seq' ? a : snap(a), snap(b)];
  }
  return out;
}

// ---------------------------------------------------------------- 칸 → 숫자
export interface Cell {
  w: number;
  h: number;
  d: Float32Array;
}

function crop(g: Gray, x0: number, y0: number, x1: number, y1: number): Cell {
  x0 = Math.max(0, Math.round(x0));
  y0 = Math.max(0, Math.round(y0));
  x1 = Math.min(g.w, Math.round(x1));
  y1 = Math.min(g.h, Math.round(y1));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = g.d[(y0 + y) * g.w + x0 + x];
  return { w, h, d };
}

type Box = [number, number, number, number]; // x, y, w, h

export function digitBoxes(c: Cell): { boxes: Box[]; soft: Float32Array } {
  const n = c.d.length;
  const sorted = Float32Array.from(c.d).sort();
  const bg = sorted[Math.floor(n / 2)];
  const dark = sorted[Math.floor(n * 0.01)];
  const soft = new Float32Array(n);
  if (bg - dark < 40) return { boxes: [], soft };
  for (let i = 0; i < n; i++) soft[i] = Math.min(1, Math.max(0, (bg - c.d[i]) / (bg - dark)));
  // 8방향 연결 요소
  const lab = new Int32Array(n).fill(-1);
  const { w, h } = c;
  const keep: Box[] = [];
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (soft[s] <= 0.5 || lab[s] >= 0) continue;
    let minx = w;
    let miny = h;
    let maxx = 0;
    let maxy = 0;
    let area = 0;
    lab[s] = s;
    stack.push(s);
    while (stack.length) {
      const p = stack.pop()!;
      const px = p % w;
      const py = (p - px) / w;
      area++;
      if (px < minx) minx = px;
      if (px > maxx) maxx = px;
      if (py < miny) miny = py;
      if (py > maxy) maxy = py;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const qx = px + dx;
          const qy = py + dy;
          if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
          const q = qy * w + qx;
          if (soft[q] > 0.5 && lab[q] < 0) {
            lab[q] = s;
            stack.push(q);
          }
        }
    }
    const bw = maxx - minx + 1;
    const bh = maxy - miny + 1;
    if (area < 0.004 * h * w || bh < 0.28 * h) continue; // 점, 얼룩
    if ((bw > 0.6 * w && bh < 0.25 * h) || (bh > 0.9 * h && bw < 0.08 * w)) continue; // 칸 선 조각
    keep.push([minx, miny, bw, bh]);
  }
  keep.sort((a, b) => a[0] - b[0]);
  const merged: Box[] = [];
  for (const b of keep) {
    const m = merged[merged.length - 1];
    if (m && b[0] < m[0] + m[2] - 1) {
      const nx = Math.min(m[0], b[0]);
      const ny = Math.min(m[1], b[1]);
      merged[merged.length - 1] = [nx, ny, Math.max(m[0] + m[2], b[0] + b[2]) - nx, Math.max(m[1] + m[3], b[1] + b[3]) - ny];
    } else merged.push(b);
  }
  return { boxes: merged, soft };
}

/** 면적 평균 크기 변환 (ocr/pipeline.py area_resize와 같은 계산) */
export function areaResize(a: Float32Array, w: number, h: number, nw: number, nh: number): Float32Array {
  const out = new Float32Array(nw * nh);
  const sx = w / nw;
  const sy = h / nh;
  for (let oy = 0; oy < nh; oy++) {
    const y0 = oy * sy;
    const y1 = (oy + 1) * sy;
    for (let ox = 0; ox < nw; ox++) {
      const x0 = ox * sx;
      const x1 = (ox + 1) * sx;
      let acc = 0;
      let area = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy);
        if (wy <= 0) continue;
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          const wx = Math.min(x1, xx + 1) - Math.max(x0, xx);
          if (wx <= 0) continue;
          acc += a[Math.min(yy, h - 1) * w + Math.min(xx, w - 1)] * wx * wy;
          area += wx * wy;
        }
      }
      out[oy * nw + ox] = area ? acc / area : 0;
    }
  }
  return out;
}

export function normDigit(soft: Float32Array, cw: number, box: Box): Float32Array {
  const [x, y, w, h] = box;
  const c = new Float32Array(w * h);
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) c[yy * w + xx] = soft[(y + yy) * cw + x + xx];
  const s = Math.min((DIG_W - 2) / w, (DIG_H - 2) / h);
  const nw = Math.max(1, Math.round(w * s));
  const nh = Math.max(1, Math.round(h * s));
  const r = areaResize(c, w, h, nw, nh);
  const out = new Float32Array(DIG_W * DIG_H);
  const ox = Math.floor((DIG_W - nw) / 2);
  const oy = Math.floor((DIG_H - nh) / 2);
  for (let yy = 0; yy < nh; yy++) for (let xx = 0; xx < nw; xx++) out[(oy + yy) * DIG_W + ox + xx] = r[yy * nw + xx];
  return out;
}

// ---------------------------------------------------------------- 분류기 (MLP 384-96-10)
export interface Model {
  W1: Float32Array; // 384x96 (행 우선)
  b1: Float32Array;
  W2: Float32Array; // 96x10
  b2: Float32Array;
}

export function parseModel(json: { shape: number[]; b64: string }): Model {
  const [i, hdn, o] = json.shape;
  const bin = atob(json.b64);
  const buf = new ArrayBuffer(bin.length);
  const u8 = new Uint8Array(buf);
  for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
  const f = new Float32Array(buf);
  let p = 0;
  const take = (n: number) => f.subarray(p, (p += n));
  return { W1: take(i * hdn), b1: take(hdn), W2: take(hdn * o), b2: take(o) };
}

export function predict(m: Model, x: Float32Array): Float32Array {
  const hdn = m.b1.length;
  const o = m.b2.length;
  const hv = new Float32Array(hdn);
  for (let j = 0; j < hdn; j++) hv[j] = m.b1[j];
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    if (xi === 0) continue;
    const row = i * hdn;
    for (let j = 0; j < hdn; j++) hv[j] += xi * m.W1[row + j];
  }
  for (let j = 0; j < hdn; j++) if (hv[j] < 0) hv[j] = 0;
  const z = new Float32Array(o);
  for (let k = 0; k < o; k++) z[k] = m.b2[k];
  for (let j = 0; j < hdn; j++) {
    const hj = hv[j];
    if (hj === 0) continue;
    for (let k = 0; k < o; k++) z[k] += hj * m.W2[j * o + k];
  }
  const mx = Math.max(...z);
  let s = 0;
  for (let k = 0; k < o; k++) s += (z[k] = Math.exp(z[k] - mx));
  for (let k = 0; k < o; k++) z[k] /= s;
  return z;
}

export interface CellRead {
  value: number | null; // null = 사진에 다 안 찍힘
  conf: number;
}

export function readCell(m: Model, c: Cell | null): CellRead {
  if (!c) return { value: null, conf: 0 };
  const { boxes, soft } = digitBoxes(c);
  if (!boxes.length) return { value: 0, conf: 1 };
  let conf = 1;
  let s = '';
  for (const b of boxes.slice(0, 2)) {
    const p = predict(m, normDigit(soft, c.w, b));
    let k = 0;
    for (let i = 1; i < p.length; i++) if (p[i] > p[k]) k = i;
    s += k;
    conf = Math.min(conf, p[k]);
  }
  return { value: Number(s), conf };
}

// ---------------------------------------------------------------- 전체 실행
export interface RowResult {
  row: number;
  cheer: CellRead;
  family: CellRead;
  total: CellRead;
  seq: CellRead;
  flags: string[]; // 확인이 필요한 이유
  band: [number, number]; // 정면 이미지에서 이 줄의 y 범위 (미리보기용)
}

export interface OcrResult {
  rows: RowResult[];
  ok: boolean;
  warnings: string[];
  rect: Gray;
}

export const CONF_MIN = 0.9;

export function runOcr(src: Gray, corners: Pt[], rows: number, model: Model): OcrResult {
  const { img, mask } = rectify(src, corners);
  const bin = binary(img);
  const { bounds, info } = findRows(bin, img.w, img.h, rows);
  const cols = findCols(bin, img.w, img.h);
  const warnings: string[] = [];
  if (!info.ok) warnings.push(`${info.reason}. 네 모서리를 표 끝에 정확히 맞춰 주세요.`);
  const cellAt = (r: number, name: ColName): Cell | null => {
    const y0 = bounds[r - 1];
    const y1 = bounds[r];
    const [x0, x1] = cols[name];
    const my = 0.14 * (y1 - y0);
    const mx = 0.06 * (x1 - x0);
    const a = y0 + my;
    const b = y1 - my;
    const c = x0 + mx;
    const d = x1 - mx;
    // 사진에 다 찍히지 않은 칸
    let inside = 0;
    let tot = 0;
    for (let y = Math.max(0, Math.round(a)); y < Math.min(img.h, Math.round(b)); y++)
      for (let x = Math.max(0, Math.round(c)); x < Math.min(img.w, Math.round(d)); x++) {
        inside += mask[y * img.w + x];
        tot++;
      }
    if (!tot || inside / tot < 0.98) return null;
    return crop(img, c, a, d, b);
  };
  const out: RowResult[] = [];
  for (let r = 1; r <= rows; r++) {
    const cheer = readCell(model, cellAt(r, 'cheer'));
    const family = readCell(model, cellAt(r, 'family'));
    const total = readCell(model, cellAt(r, 'total'));
    const seq = r > rows - 4 ? readCell(model, cellAt(r, 'seq')) : { value: null, conf: 0 };
    const flags: string[] = [];
    if (cheer.value === null || family.value === null) flags.push('사진에 다 찍히지 않음');
    if ((cheer.value !== null && cheer.conf < CONF_MIN) || (family.value !== null && family.conf < CONF_MIN)) flags.push('글자가 흐림');
    if (cheer.value !== null && family.value !== null && total.value !== null && total.conf >= CONF_MIN && cheer.value + family.value !== total.value)
      flags.push(`합계 불일치 (TOTAL ${total.value})`);
    out.push({ row: r, cheer, family, total, seq, flags, band: [bounds[r - 1], bounds[r]] });
  }
  const noTotal = out.filter((x) => x.total.value === null).length;
  if (noTotal) warnings.push(`TOTAL 칸이 사진에 다 나오지 않은 줄이 ${noTotal}개 있어 합계 검증을 하지 못했습니다. TOTAL 칸까지 나오게 다시 찍으면 더 정확합니다.`);
  // 아래쪽 순번 숫자로 줄 맞춤 확인 (위쪽은 글자가 작아 읽기 어려움)
  const seqChecks = out.slice(-4).filter((x) => x.seq.value !== null && x.seq.conf >= CONF_MIN && x.seq.value !== 0);
  const seqMatch = seqChecks.filter((x) => x.seq.value === x.row).length;
  if (seqChecks.length >= 2 && seqMatch === 0) {
    const sample = seqChecks[seqChecks.length - 1];
    warnings.push(`마지막 줄 번호가 ${sample.seq.value}(으)로 읽혔습니다. 종이 명단 줄 수와 선수단 인원(${rows}명)이 맞는지 확인하세요.`);
  }
  return { rows: out, ok: info.ok && warnings.length === 0, warnings, rect: img };
}

/** 사진(캔버스 픽셀) → 회색조 */
export function toGray(rgba: Uint8ClampedArray, w: number, h: number): Gray {
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  return { w, h, d };
}
