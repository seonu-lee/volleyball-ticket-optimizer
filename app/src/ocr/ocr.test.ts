// 실제 명단 사진(실명 포함, 레포 밖)으로 Python 구현과 같은 결과가 나오는지 확인. 파일이 없으면 건너뜀.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { runOcr, parseModel, homography, applyH, type Pt } from './ocr';
import modelJson from './digits_mlp.json';

const BIN = '/home/claude/ocrwork/p2_gray.bin';
const REF = '/home/claude/ocrwork/p2_ref.json';

describe('OCR 기본 계산', () => {
  it('호모그래피가 네 점을 정확히 옮긴다', () => {
    const a: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const b: Pt[] = [[3, 5], [40, 2], [44, 60], [1, 50]];
    const m = homography(a, b);
    a.forEach((p, i) => {
      const q = applyH(m, p[0], p[1]);
      expect(q[0]).toBeCloseTo(b[i][0], 6);
      expect(q[1]).toBeCloseTo(b[i][1], 6);
    });
  });
});

describe.skipIf(!existsSync(BIN))('실제 사진 (Python 결과와 비교)', () => {
  it('응원/가족 칸이 Python 구현과 같게 읽힌다', () => {
    const ref = JSON.parse(readFileSync(REF, 'utf8'));
    const [h, w] = ref.shape;
    const raw = readFileSync(BIN);
    const d = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) d[i] = raw[i];
    const res = runOcr({ w, h, d }, ref.corners, 32, parseModel(modelJson));
    let same = 0;
    let n = 0;
    const diff: string[] = [];
    for (const r of res.rows)
      for (const c of ['cheer', 'family', 'total'] as const) {
        const py = ref.pred[`${r.row}-${c}`];
        n++;
        if (r[c].value === py) same++;
        else diff.push(`${r.row}-${c}: ts ${r[c].value} py ${py}`);
      }
    console.log('same', same, '/', n, diff, res.warnings, res.rows.slice(-4).map((x) => x.seq));
    expect(same / n).toBeGreaterThan(0.95);
  });
});
