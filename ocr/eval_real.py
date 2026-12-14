"""실제 명단 사진으로 정확도 측정 (사진은 실명이 있어 레포에 올리지 않음)"""
import sys, pickle, json, cv2, numpy as np
from pipeline import rectify, cells, read_cell, photo_mask
from gt_p2 import gt
clf = pickle.load(open('/home/claude/ocrwork/clf.pkl', 'rb'))
img = cv2.imread('/home/claude/ocrwork/real/p2.png')
C = [[42.5, 159.0], [544.16, 56.1], [861.7, 609.77], [57.5, 598.5]]
cs, info, cols = cells(rectify(img, C), photo_mask(img, C))
print(info)
err = 0; tot = 0; nz_ok = 0; nz = 0; rows_bad = []
for r in range(1, 33):
    vals = {}
    for c in ('cheer', 'family', 'total'):
        v, conf, n = read_cell(cs[(r, c)], clf.predict_proba)
        vals[c] = (v, conf)
        g = gt(r, c)
        if v is None:
            unread = globals().setdefault('unread', []); unread.append((r, c)); continue
        tot += 1
        if g: nz += 1; nz_ok += (v == g)
        flag = conf < 0.9
        if flag: globals().setdefault('flags', []).append((r, c, v, g))
        if v != g:
            err += 1
            print(f'row {r:2d} {c:6s} pred {v} (conf {conf:.2f}) gt {g}')
    if None not in (vals['cheer'][0], vals['family'][0], vals['total'][0]) and vals['cheer'][0] + vals['family'][0] != vals['total'][0]:
        rows_bad.append(r)
print(f'cell acc {(tot-err)/tot:.3f} ({tot-err}/{tot}), nonzero acc {nz_ok}/{nz}')
print('row checksum failures', rows_bad)
print('unreadable (photo cut)', globals().get('unread'))
print('low confidence', globals().get('flags'))
