"""합성 학습 데이터: 명단 칸과 비슷한 이미지를 만들어 숫자 조각(16x24)을 뽑는다.

실제 칸은 사진에서 숫자 높이가 10~20px 정도로 작고, 펴기 과정에서 확대되며 흐려진다.
그래서 작은 크기로 그린 뒤 확대하고, 흐림/잡음/기울기/굵기/JPEG 압축을 무작위로 섞는다.
"""
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from pipeline import digit_boxes, norm_digit

FONTS = [
    ('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 1),
    ('/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc', 1),
    ('/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', 1),
    ('/usr/share/fonts/opentype/noto/NotoSansCJK-DemiLight.ttc', 1),
    ('/usr/share/fonts/opentype/inter/Inter-Regular.otf', 0),
    ('/usr/share/fonts/opentype/inter/Inter-Medium.otf', 0),
    ('/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', 0),
    ('/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf', 0),
]
_cache = {}


def font(path, size):
    k = (path, size)
    if k not in _cache:
        _cache[k] = ImageFont.truetype(path, size, index=0)
    return _cache[k]


def render_cell(text, rng, cw=190, ch=39):
    """칸 하나(펴진 좌표 크기)를 그린다. 작은 해상도로 그리고 확대해 흐림을 흉내 낸다."""
    scale = rng.uniform(0.22, 0.6)  # 사진 속 실제 해상도 비율
    sw, sh = max(20, int(cw * scale)), max(8, int(ch * scale))
    bg = int(rng.uniform(150, 235))
    ink = int(rng.uniform(10, min(80, bg - 80)))
    im = Image.new('L', (sw * 4, sh * 4), bg)  # 4배로 그린 뒤 줄여서 안티에일리어싱
    d = ImageDraw.Draw(im)
    path, _ = FONTS[rng.integers(len(FONTS))]
    fs = int(sh * 4 * rng.uniform(0.55, 0.85))
    f = font(path, fs)
    bbox = d.textbbox((0, 0), text, font=f)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = (sw * 4 - tw) / 2 + rng.uniform(-0.15, 0.15) * sw * 4 - bbox[0]
    y = (sh * 4 - th) / 2 + rng.uniform(-0.08, 0.08) * sh * 4 - bbox[1]
    d.text((x, y), text, fill=ink, font=f)
    a = np.array(im.resize((sw, sh), Image.LANCZOS), np.float32)
    # 확대 (펴기 과정)
    a = cv2.resize(a, (cw, ch), interpolation=cv2.INTER_LINEAR)
    # 기울기/전단
    ang = rng.uniform(-3, 3)
    sh_ = rng.uniform(-0.12, 0.12)
    M = cv2.getRotationMatrix2D((cw / 2, ch / 2), ang, 1.0)
    M[0, 1] += sh_
    a = cv2.warpAffine(a, M, (cw, ch), borderMode=cv2.BORDER_REPLICATE)
    # 칸 선 조각 (가장자리에 남는 표 선)
    t = int(rng.integers(1, 4))
    if rng.random() < 0.4:
        a[:t, :] = ink + 30
    if rng.random() < 0.4:
        a[-t:, :] = ink + 30
    if rng.random() < 0.2:
        a[:, :t] = ink + 30
    if rng.random() < 0.7:
        a = cv2.GaussianBlur(a, (0, 0), rng.uniform(0.3, 1.6))
    a += rng.normal(0, rng.uniform(1, 9), a.shape)
    # 조명 기울기
    gx = np.linspace(-1, 1, cw)[None, :] * rng.uniform(-15, 15)
    a += gx
    a = np.clip(a, 0, 255).astype(np.uint8)
    if rng.random() < 0.6:
        q = int(rng.uniform(35, 90))
        a = cv2.imdecode(cv2.imencode('.jpg', a, [cv2.IMWRITE_JPEG_QUALITY, q])[1], 0)
    return a


def make_dataset(n_per_digit=2500, seed=0):
    rng = np.random.default_rng(seed)
    X, y = [], []
    for digit in range(10):
        got = 0
        tries = 0
        while got < n_per_digit and tries < n_per_digit * 3:
            tries += 1
            # 같은 칸에 다른 숫자가 붙은 경우도 학습 (두 자리 수의 한 자리)
            other = str(rng.integers(0, 10))
            pos = rng.integers(0, 3)
            text = str(digit) if pos == 0 else (str(digit) + other if pos == 1 else other + str(digit))
            cell = render_cell(text, rng)
            boxes, ink = digit_boxes(cell)
            if not boxes:
                continue
            want = len(text)
            if len(boxes) != want:
                continue
            idx = 0 if pos in (0, 1) else 1
            X.append(norm_digit(ink, boxes[idx]).ravel())
            y.append(digit)
            got += 1
    return np.array(X, np.float32), np.array(y)
