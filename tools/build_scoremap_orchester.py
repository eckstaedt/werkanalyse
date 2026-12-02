"""Erzeugt seed/scoremap-orchester.json für die Orchesterpartitur (ein System pro Seite, S. 2-17).

Aufruf:  pdftoppm -r 200 -gray -png seed/orchester.pdf /tmp/o && python3 tools/build_scoremap_orchester.py /tmp/o
"""
import sys, json
import numpy as np
from PIL import Image

K = 72.0 / 200
# erster Takt je Seite (aus der Partitur abgelesen); Anzahl wird gegen die Erkennung geprüft
FIRST = {2: 1, 3: 7, 4: 15, 5: 21, 6: 28, 7: 33, 8: 37, 9: 43, 10: 49, 11: 56, 12: 62, 13: 67, 14: 71, 15: 75, 16: 80, 17: 86}
LAST = 92


def detect(path):
    im = np.array(Image.open(path).convert("L")) < 128
    H, W = im.shape
    rows = im.sum(1)
    ys = []
    for y in range(H):
        if rows[y] > 0.45 * W:
            if ys and y - ys[-1][-1] <= 1: ys[-1].append(y)
            else: ys.append([y])
    ys = [int(np.mean(g)) for g in ys]
    staves, cur = [], [ys[0]]
    for y in ys[1:]:
        if y - cur[-1] < 25: cur.append(y)
        else: staves.append(cur); cur = [y]
    staves.append(cur)
    staves = [(s[0], s[-1]) for s in staves]
    xs = np.where(im[staves[0][0]])[0]
    x0 = int(xs.min())
    cols = [x for x in range(x0, int(xs.max()) + 1) if all(im[a:b + 1, x].mean() > 0.97 for a, b in staves)]
    g = []
    for x in cols:
        if g and x - g[-1][-1] <= 14: g[-1].append(x)
        else: g.append([x])
    bars = [(gg[0], gg[-1]) for gg in g]
    return x0, staves, bars


def main(d):
    out = {"dpi": 200, "pages": [{"page": 1, "systems": []}]}
    pages = sorted(FIRST)
    for p in pages:
        x0, staves, bars = detect(f"{d}/g-{p:02d}.png")
        edges = [b for b in bars if b[0] > x0 + 20]
        nxt = FIRST.get(p + 1, LAST + 1)
        nums = [str(n) for n in range(FIRST[p], nxt)]
        if len(edges) != len(nums):
            raise SystemExit(f"Seite {p}: {len(edges)} Takte erkannt, {len(nums)} erwartet")
        starts = [x0 + 10] + [b[1] for b in edges[:-1]]
        out["pages"].append({"page": p, "systems": [{
            "staves": [[round(a * K, 2), round(b * K, 2)] for a, b in staves],
            "measures": [{"n": n, "x0": round(s * K, 2), "x1": round(e[0] * K, 2)} for n, s, e in zip(nums, starts, edges)],
        }]})
    json.dump(out, open("seed/scoremap-orchester.json", "w"), indent=1)
    print("ok")


if __name__ == "__main__":
    main(sys.argv[1])
