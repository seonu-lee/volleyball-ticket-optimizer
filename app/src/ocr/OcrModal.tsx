// 명단 사진으로 숫자 채우기: 사진 선택 → 네 모서리 맞추기 → 인식 → 확인 후 명단에 채우기
import { useEffect, useRef, useState } from 'react';
import { runOcr, parseModel, toGray, CONF_MIN, type Gray, type Model, type OcrResult, type Pt } from './ocr';

export interface OcrApply {
  row: number;
  cheer: number | null;
  family: number | null;
}

interface Props {
  names: string[]; // 선수단 순서대로 (1번 줄 = names[0])
  onApply: (rows: OcrApply[]) => void;
  onClose: () => void;
}

const MAX_SIDE = 1600;
const LABELS = ['1번 줄 왼쪽 위', 'TOTAL 칸 오른쪽 위', 'TOTAL 칸 오른쪽 아래', '마지막 줄 왼쪽 아래'];
let modelCache: Model | null = null;
const loadModel = async () => (modelCache ??= parseModel((await import('./digits_mlp.json')).default));

export function OcrModal({ names, onApply, onClose }: Props) {
  const [step, setStep] = useState<'pick' | 'corners' | 'busy' | 'review'>('pick');
  const [photo, setPhoto] = useState<{ url: string; gray: Gray; w: number; h: number } | null>(null);
  const [corners, setCorners] = useState<Pt[]>([]);
  const [result, setResult] = useState<OcrResult | null>(null);
  const [err, setErr] = useState('');

  const onFile = async (f?: File) => {
    if (!f) return;
    setErr('');
    try {
      const bmp = await createImageBitmap(f);
      const s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * s);
      const h = Math.round(bmp.height * s);
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0, w, h);
      const gray = toGray(ctx.getImageData(0, 0, w, h).data, w, h);
      setPhoto({ url: cv.toDataURL('image/jpeg', 0.85), gray, w, h });
      setCorners([
        [w * 0.06, h * 0.12],
        [w * 0.94, h * 0.12],
        [w * 0.94, h * 0.92],
        [w * 0.06, h * 0.92],
      ]);
      setStep('corners');
      loadModel(); // 미리 받아두기
    } catch {
      setErr('사진을 열지 못했습니다. 다른 사진을 선택하세요.');
    }
  };

  const recognize = () => {
    if (!photo) return;
    setStep('busy');
    setTimeout(async () => {
      try {
        const model = await loadModel();
        setResult(runOcr(photo.gray, corners, names.length, model));
        setStep('review');
      } catch {
        setErr('인식 중 오류가 발생했습니다. 모서리를 다시 맞춰 보세요.');
        setStep('corners');
      }
    }, 30);
  };

  return (
    <div className="ocr-overlay" role="dialog" aria-modal="true" aria-label="사진으로 채우기">
      <div className="ocr-top">
        <b>사진으로 채우기</b>
        <button className="mini" onClick={onClose}>닫기</button>
      </div>
      {err && <p className="err small">{err}</p>}

      {step === 'pick' && (
        <div className="list">
          <p className="small">명단을 책상에 놓고 정면 위에서 찍은 사진을 선택하세요.</p>
          <ul className="small mute" style={{ margin: 0, paddingLeft: 18 }}>
            <li>표 전체가 나오게 찍습니다. 오른쪽 TOTAL 칸 끝까지 사진 안에 들어와야 합니다.</li>
            <li>TOTAL 칸은 응원 + 가족 합계를 확인하는 데 씁니다.</li>
            <li>그림자와 빛 반사를 피합니다.</li>
          </ul>
          {/* capture가 있으면 휴대폰이 카메라만 열어서, 갤러리용 입력을 따로 둔다 (DL-043) */}
          <label className="primary big filebtn">
            카메라로 찍기
            <input type="file" accept="image/*" capture="environment" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} hidden />
          </label>
          <label className="big filebtn ghost">
            갤러리에서 선택
            <input type="file" accept="image/*" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} hidden />
          </label>
        </div>
      )}

      {step === 'corners' && photo && (
        <div className="list">
          <CornerGuide />
          <CornerEditor photo={photo} corners={corners} setCorners={setCorners} />
          <div className="row">
            <button onClick={() => setStep('pick')}>다른 사진</button>
            <button className="primary" onClick={recognize}>인식하기</button>
          </div>
        </div>
      )}

      {step === 'busy' && <p style={{ padding: 24 }}>인식 중입니다…</p>}

      {step === 'review' && result && (
        <Review result={result} names={names} onBack={() => setStep('corners')} onApply={onApply} />
      )}
    </div>
  );
}

/** 어느 모서리를 맞추는지 보여주는 작은 그림 */
function CornerGuide() {
  return (
    <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
      <svg viewBox="0 0 120 80" width="120" height="80" style={{ flex: 'none' }} aria-hidden="true">
        <rect x="4" y="4" width="112" height="72" fill="none" stroke="currentColor" opacity=".35" />
        {[16, 28, 40, 52, 64].map((y) => <line key={y} x1="4" x2="116" y1={y} y2={y} stroke="currentColor" opacity=".2" />)}
        {[14, 36, 62, 78, 94, 110].map((x) => <line key={x} y1="4" y2="76" x1={x} x2={x} stroke="currentColor" opacity=".2" />)}
        <text x="66" y="13" fontSize="6" fill="currentColor">응원</text>
        <text x="80" y="13" fontSize="6" fill="currentColor">가족</text>
        <text x="96" y="13" fontSize="5" fill="currentColor">TOTAL</text>
        <rect x="4" y="16" width="106" height="60" fill="none" stroke="#e0115f" strokeWidth="2" />
        {([[4, 16, '1'], [110, 16, '2'], [110, 76, '3'], [4, 76, '4']] as const).map(([x, y, t]) => (
          <g key={t}>
            <circle cx={x} cy={y} r="5" fill="#e0115f" />
            <text x={x} y={y + 2} fontSize="6" fill="#fff" textAnchor="middle">{t}</text>
          </g>
        ))}
      </svg>
      <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
        {LABELS.map((l) => <li key={l}>{l}</li>)}
      </ol>
    </div>
  );
}

function CornerEditor({ photo, corners, setCorners }: { photo: { url: string; w: number; h: number }; corners: Pt[]; setCorners: (c: Pt[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / photo.w));
    ro.observe(el);
    return () => ro.disconnect();
  }, [photo.w]);

  const toImg = (e: React.PointerEvent): Pt => {
    const r = box.current!.getBoundingClientRect();
    return [Math.min(photo.w, Math.max(0, (e.clientX - r.left) / scale)), Math.min(photo.h, Math.max(0, (e.clientY - r.top) / scale))];
  };
  const down = (e: React.PointerEvent) => {
    const p = toImg(e);
    let best = 0;
    corners.forEach((c, i) => {
      if (Math.hypot(c[0] - p[0], c[1] - p[1]) < Math.hypot(corners[best][0] - p[0], corners[best][1] - p[1])) best = i;
    });
    // 손가락에서 가장 가까운 모서리를 잡는다 (너무 멀면 무시)
    if (Math.hypot(corners[best][0] - p[0], corners[best][1] - p[1]) * scale > 60) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setActive(best);
  };
  const move = (e: React.PointerEvent) => {
    if (active === null) return;
    const p = toImg(e);
    setCorners(corners.map((c, i) => (i === active ? p : c)));
  };
  const up = () => setActive(null);

  const poly = corners.map((c) => `${c[0] * scale},${c[1] * scale}`).join(' ');
  const mag = active !== null ? corners[active] : null;
  const Z = 3;
  const MS = 120;
  return (
    <div>
      <div
        ref={box}
        className="corner-box"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <img ref={img} src={photo.url} alt="명단 사진" draggable={false} />
        <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0 }}>
          <polygon points={poly} fill="rgba(224,17,95,.08)" stroke="#e0115f" strokeWidth="1.5" />
          {corners.map((c, i) => (
            <g key={i}>
              <circle cx={c[0] * scale} cy={c[1] * scale} r={active === i ? 16 : 13} fill="rgba(224,17,95,.25)" stroke="#e0115f" strokeWidth="2" />
              <circle cx={c[0] * scale} cy={c[1] * scale} r="2" fill="#e0115f" />
              <text x={c[0] * scale + (i === 1 || i === 2 ? -22 : 16)} y={c[1] * scale + (i < 2 ? -10 : 20)} fontSize="13" fontWeight="700" fill="#e0115f">{i + 1}</text>
            </g>
          ))}
        </svg>
        {mag && (
          <div
            className="magnifier"
            style={{
              left: mag[0] * scale > (box.current?.clientWidth ?? 0) / 2 ? 8 : undefined,
              right: mag[0] * scale > (box.current?.clientWidth ?? 0) / 2 ? undefined : 8,
              width: MS,
              height: MS,
              backgroundImage: `url(${photo.url})`,
              backgroundSize: `${photo.w * scale * Z}px ${photo.h * scale * Z}px`,
              backgroundPosition: `${-(mag[0] * scale * Z - MS / 2)}px ${-(mag[1] * scale * Z - MS / 2)}px`,
            }}
          >
            <span className="cross" />
          </div>
        )}
      </div>
      <p className="small mute">빨간 원을 끌어 표의 모서리에 맞춥니다. 끄는 동안 확대 화면이 나옵니다.</p>
    </div>
  );
}

function stripURL(rect: Gray, band: [number, number]): string {
  // 성명 칸부터 TOTAL 칸까지 (이름으로 줄을 확인하고 숫자를 대조)
  const x0 = 280;
  const x1 = 1180;
  const cw = x1 - x0;
  const y0 = Math.max(0, Math.floor(band[0]) - 4);
  const y1 = Math.min(rect.h, Math.ceil(band[1]) + 4);
  const h = y1 - y0;
  const cv = document.createElement('canvas');
  cv.width = cw;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  const id = ctx.createImageData(cw, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < cw; x++) {
      const v = rect.d[(y0 + y) * rect.w + x0 + x];
      const i = (y * cw + x) * 4;
      id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
      id.data[i + 3] = 255;
    }
  ctx.putImageData(id, 0, 0);
  return cv.toDataURL('image/jpeg', 0.7);
}

function Review({ result, names, onBack, onApply }: { result: OcrResult; names: string[]; onBack: () => void; onApply: (r: OcrApply[]) => void }) {
  const [vals, setVals] = useState(() =>
    result.rows.map((r) => ({
      cheer: r.cheer.value === null ? '' : r.cheer.value ? String(r.cheer.value) : '',
      family: r.family.value === null ? '' : r.family.value ? String(r.family.value) : '',
    })),
  );
  const strips = useRef<string[]>([]);
  if (!strips.current.length) strips.current = result.rows.map((r) => stripURL(result.rect, r.band));
  const flagged = result.rows.filter((r) => r.flags.length).length;
  const [onlyBad, setOnlyBad] = useState(false);
  const sum = (k: 'cheer' | 'family') => vals.reduce((a, v) => a + (Number(v[k]) || 0), 0);
  return (
    <div className="list">
      {result.warnings.map((w, i) => <div key={i} className="banner warn small">{w}</div>)}
      <div className="banner info small">
        {flagged ? <><b>{flagged}줄</b>은 확인이 필요합니다(빨간 표시). 사진과 비교해 고친 뒤 채우세요.</> : '모든 줄이 검증을 통과했습니다. 사진과 한 번 더 비교한 뒤 채우세요.'}
        <br />
        응원 {sum('cheer')} / 가족 {sum('family')}
      </div>
      {flagged > 0 && (
        <div className="seg" role="group" aria-label="표시 범위">
          <button aria-pressed={!onlyBad} onClick={() => setOnlyBad(false)}>전체 {result.rows.length}줄</button>
          <button aria-pressed={onlyBad} onClick={() => setOnlyBad(true)}>확인 필요 {flagged}줄</button>
        </div>
      )}
      {result.rows.map((r, i) => (onlyBad && !r.flags.length ? null : (
        <div key={r.row} className={`ocr-row ${r.flags.length ? 'bad' : ''}`}>
          <div className="ocr-row-head">
            <b>{r.row}. {names[i] ?? '(선수단에 없음)'}</b>
            {r.flags.length > 0 && <span className="err small">{r.flags.join(', ')}</span>}
          </div>
          <img src={strips.current[i]} alt={`${r.row}번 줄 사진`} className="ocr-strip" />
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <label className="small mute" style={{ flex: 'none' }}>응원</label>
            <input
              inputMode="numeric"
              value={vals[i].cheer}
              className={r.cheer.value === null || r.cheer.conf < CONF_MIN ? 'warn-input' : ''}
              onChange={(e) => setVals(vals.map((v, k) => (k === i ? { ...v, cheer: e.target.value } : v)))}
            />
            <label className="small mute" style={{ flex: 'none' }}>가족</label>
            <input
              inputMode="numeric"
              value={vals[i].family}
              className={r.family.value === null || r.family.conf < CONF_MIN ? 'warn-input' : ''}
              onChange={(e) => setVals(vals.map((v, k) => (k === i ? { ...v, family: e.target.value } : v)))}
            />
          </div>
        </div>
      )))}
      <div className="savebar">
        <button onClick={onBack}>모서리 다시 맞추기</button>
        <button
          className="primary"
          onClick={() =>
            onApply(
              result.rows.map((r, i) => ({
                row: r.row,
                // 사진에 안 찍혀 읽지 못한 칸을 비워두면 기존 값을 그대로 둔다
                cheer: vals[i].cheer === '' && r.cheer.value === null ? null : Number(vals[i].cheer.replace(/[^\d]/g, '')) || 0,
                family: vals[i].family === '' && r.family.value === null ? null : Number(vals[i].family.replace(/[^\d]/g, '')) || 0,
              })),
            )
          }
        >
          명단에 채우기
        </button>
      </div>
    </div>
  );
}
