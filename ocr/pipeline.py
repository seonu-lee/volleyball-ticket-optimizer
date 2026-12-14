"""명단 사진 → 응원석/가족석/TOTAL 숫자 읽기 파이프라인 (프로토타입, Python)

1. 사진에서 사용자가 누른 네 모서리로 원근 보정 (표를 정면으로 펴기)
2. 펴진 표에서 실제 가로/세로 선을 찾아 칸 위치를 맞춤 (모서리 오차, 종이 휨 보정)
3. 칸마다 잉크가 있는지 보고, 있으면 숫자 덩어리를 잘라 분류기로 읽음
4. 응원 + 가족 = TOTAL 규칙으로 줄마다 검증

모서리 정의 (명단 양식 기준)
  TL: 1번 줄 위쪽, 표 왼쪽 끝 / TR: 1번 줄 위쪽, TOTAL 칸 오른쪽 끝
  BR: 마지막 줄 아래쪽, TOTAL 칸 오른쪽 끝 / BL: 마지막 줄 아래쪽, 표 왼쪽 끝
"""
import cv2
import numpy as np

ROWS = 32
W, H = 1000, 1280  # 좌표계: 가족석 오른쪽 끝 x=1000, 1~32번 줄 높이 1280
RIGHT = 1180       # 모서리 TR/BR이 놓이는 x (TOTAL 칸 오른쪽 끝)
OUT_W = 1350       # TOTAL 칸까지 포함해 펴기
MARGIN = 160       # 위아래 여유 (모서리를 조금 잘못 눌러도 표 끝 선이 보이도록)
# 정면 기준 세로선 위치 (12/12 명단에서 측정): 성명|응원, 응원|가족, 가족|TOTAL, TOTAL|비고
COL_X = {'cheer': (598, 795), 'family': (795, 990), 'total': (990, 1180)}


def rectify(img, corners):
    dst = np.float32([[0, MARGIN], [RIGHT, MARGIN], [RIGHT, MARGIN + H], [0, MARGIN + H]])
    M = cv2.getPerspectiveTransform(np.float32(corners), dst)
    # 사진 밖 영역은 가장자리 픽셀을 늘려 채운다 (흰색으로 채우면 경계가 가짜 선으로 잡힘)
    return cv2.warpPerspective(img, M, (OUT_W, H + 2 * MARGIN), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def _binary(gray):
    return cv2.adaptiveThreshold(gray, 1, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 31, 12)


def _groups(idx, gap=4):
    out = []
    for i in idx:
        if out and i - out[-1][-1] <= gap:
            out[-1].append(i)
        else:
            out.append([i])
    return [float(np.mean(g)) for g in out]


def find_rows(gray):
    """가로선을 찾아 33개 경계(1번 줄 위 ~ 32번 줄 아래)를 돌려준다.
    표의 마지막 가로선을 32번 줄 아래로 보고, 거기서 위로 32칸을 센다.
    32칸 위에도 선(머리글 아래 선)이 있어야 정상으로 본다."""
    th = _binary(gray)
    h = cv2.morphologyEx(th, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (60, 1)))
    prof = h[:, 600:990].sum(1)
    lines = _groups([y for y in range(len(prof)) if prof[y] > 0.35 * 390])
    exp = H / ROWS
    if len(lines) < 10:
        return MARGIN + np.linspace(0, H, ROWS + 1), {'ok': False, 'reason': '가로선을 찾지 못함', 'lines': len(lines)}
    diffs = np.diff(lines)
    d = float(np.median(diffs[(diffs > 0.6 * exp) & (diffs < 1.4 * exp)])) if np.any((diffs > 0.6 * exp) & (diffs < 1.4 * exp)) else exp
    # 표 안의 선들: 줄 간격으로 이어지는 가장 긴 연속 구간
    runs, cur = [], [lines[0]]
    for y in lines[1:]:
        if abs((y - cur[-1]) - d) < 0.3 * d or abs((y - cur[-1]) - 2 * d) < 0.3 * d:
            cur.append(y)
        else:
            runs.append(cur)
            cur = [y]
    runs.append(cur)
    run = max(runs, key=lambda r: r[-1] - r[0])
    last = run[-1]
    ks, ys = [], []
    for y in run:
        k = ROWS - round((last - y) / d)
        if 0 <= k <= ROWS:
            ks.append(k)
            ys.append(y)
    A = np.vstack([np.ones(len(ks)), ks]).T
    a, dd = np.linalg.lstsq(A, np.array(ys), rcond=None)[0]
    bounds = a + dd * np.arange(ROWS + 1)
    resid = np.abs(np.array(ys) - (a + dd * np.array(ks)))
    top_ok = 0 in ks
    n_rows = int(round((run[-1] - run[0]) / dd))  # 머리글 아래부터 표 끝까지 줄 수
    info = {'ok': bool(top_ok and resid.max() < 0.25 * dd), 'rows_detected': n_rows, 'lines': len(lines), 'matched': len(ks),
            'pitch': float(dd), 'max_resid': float(resid.max()), 'top_found': bool(top_ok)}
    if not top_ok:
        info['reason'] = '1번 줄 위 선이 32칸 위에 없음 (모서리 확인 필요)'
    return bounds, info


def find_cols(gray):
    th = _binary(gray)
    v = cv2.morphologyEx(th, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, 60)))
    prof = v[MARGIN:MARGIN + H].sum(0)
    xs = _groups([x for x in range(len(prof)) if prof[x] > 150])
    snap = lambda e: min(xs, key=lambda x: abs(x - e)) if xs and min(abs(x - e) for x in xs) < 40 else e
    return {k: (snap(a), snap(b)) for k, (a, b) in COL_X.items()}


def photo_mask(img, corners):
    """펴진 좌표에서 원래 사진 안에 있는 영역(1)과 밖(0)"""
    dst = np.float32([[0, MARGIN], [RIGHT, MARGIN], [RIGHT, MARGIN + H], [0, MARGIN + H]])
    M = cv2.getPerspectiveTransform(np.float32(corners), dst)
    ones = np.ones(img.shape[:2], np.uint8)
    return cv2.warpPerspective(ones, M, (OUT_W, H + 2 * MARGIN), flags=cv2.INTER_NEAREST, borderValue=0)


def cells(rect, mask=None):
    """(row, col) → 칸 이미지(회색조). row 1..32. mask가 있으면 사진 밖으로 나간 칸은 None"""
    gray = cv2.cvtColor(rect, cv2.COLOR_BGR2GRAY) if rect.ndim == 3 else rect
    ys, info = find_rows(gray)
    cols = find_cols(gray)
    out = {}
    for r in range(ROWS):
        y0, y1 = ys[r], ys[r + 1]
        my = 0.14 * (y1 - y0)
        for name, (x0, x1) in cols.items():
            mx = 0.06 * (x1 - x0)
            a, b = int(round(y0 + my)), int(round(y1 - my))
            c, d = int(round(x0 + mx)), int(round(x1 - mx))
            if mask is not None and mask[max(a, 0):max(b, 1), max(c, 0):max(d, 1)].mean() < 0.98:
                out[(r + 1, name)] = None  # 사진에 다 안 찍힌 칸
                continue
            out[(r + 1, name)] = gray[max(a, 0):max(b, 1), max(c, 0):max(d, 1)]
    return out, info, cols


DIG_W, DIG_H = 16, 24


def digit_boxes(cell):
    """칸 안의 숫자 덩어리들. 칸 테두리에 붙은 선 조각은 버린다."""
    if cell.size == 0:
        return [], None
    g = cell.astype(np.float32)
    bg = float(np.median(g))
    dark = float(np.percentile(g, 1))
    if bg - dark < 40:  # 대비가 거의 없으면 빈칸
        return [], np.zeros_like(g)
    # 잉크 정도(0~1): 배경=0, 가장 진한 곳=1. 분류기에는 이 연속값을 넣는다
    soft = np.clip((bg - g) / (bg - dark), 0, 1)
    ink = (soft > 0.5).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink, 8)
    hh, ww = ink.shape
    keep = []
    for i in range(1, n):
        x, y, w, h, area = st[i]
        if area < 0.004 * hh * ww or h < 0.28 * hh:
            continue  # 점, 얼룩
        if (w > 0.6 * ww and h < 0.25 * hh) or (h > 0.9 * hh and w < 0.08 * ww):
            continue  # 칸 선 조각
        keep.append((x, y, w, h))
    keep.sort()
    # x가 겹치는 조각은 한 숫자로 합친다
    merged = []
    for b in keep:
        if merged and b[0] < merged[-1][0] + merged[-1][2] - 1:
            x, y, w, h = merged[-1]
            nx, ny = min(x, b[0]), min(y, b[1])
            merged[-1] = (nx, ny, max(x + w, b[0] + b[2]) - nx, max(y + h, b[1] + b[3]) - ny)
        else:
            merged.append(b)
    return merged, soft


def area_resize(a, nw, nh):
    """면적 평균 축소/확대 (앱의 TypeScript 구현과 같은 계산)"""
    h, w = a.shape
    out = np.zeros((nh, nw), np.float32)
    sx, sy = w / nw, h / nh
    for oy in range(nh):
        y0, y1 = oy * sy, (oy + 1) * sy
        for ox in range(nw):
            x0, x1 = ox * sx, (ox + 1) * sx
            acc = 0.0
            area = 0.0
            for yy in range(int(np.floor(y0)), int(np.ceil(y1))):
                wy = min(y1, yy + 1) - max(y0, yy)
                if wy <= 0:
                    continue
                for xx in range(int(np.floor(x0)), int(np.ceil(x1))):
                    wx = min(x1, xx + 1) - max(x0, xx)
                    if wx <= 0:
                        continue
                    acc += a[min(yy, h - 1), min(xx, w - 1)] * wx * wy
                    area += wx * wy
            out[oy, ox] = acc / area if area else 0
    return out


def norm_digit(ink, box):
    x, y, w, h = box
    crop = ink[y:y + h, x:x + w].astype(np.float32)
    s = min((DIG_W - 2) / w, (DIG_H - 2) / h)
    nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s)))
    crop = area_resize(crop, nw, nh)
    out = np.zeros((DIG_H, DIG_W), np.float32)
    ox, oy = (DIG_W - nw) // 2, (DIG_H - nh) // 2
    out[oy:oy + nh, ox:ox + nw] = crop
    return out


def read_cell(cell, predict_proba):
    """칸 → (값, 확신도). 빈칸이면 (0, 1.0). predict_proba: (n,384) → (n,10)"""
    if cell is None:
        return None, 0.0, 0
    boxes, ink = digit_boxes(cell)
    if not boxes:
        return 0, 1.0, 0
    X = np.stack([norm_digit(ink, b).ravel() for b in boxes[:2]])
    P = predict_proba(X)
    digits = P.argmax(1)
    conf = float(P.max(1).min())
    val = int(''.join(map(str, digits)))
    return val, conf, len(boxes)
