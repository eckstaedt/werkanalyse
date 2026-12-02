"""Erzeugt seed/scoremap.json: Systeme, Notenzeilen und Takt-Positionen pro Seite.

Aufruf:  pdftoppm -r 200 -gray -png seed/score.pdf /tmp/g && python3 tools/build_scoremap.py /tmp/g
Koordinaten im Ergebnis sind PDF-Punkte (A4 = 595.28 x 841.89).
Die Taktnummern pro System sind unten fest hinterlegt (Startnummer + Korrekturen),
weil die automatische Erkennung Notenhälse manchmal für Taktstriche hält.
"""
import sys, json
import numpy as np
from PIL import Image

DPI = 200
K = 72.0 / DPI

# Taktnummern je System (Seite -> Liste je System). Länge muss zur Anzahl Takte passen.
NUMBERS = {
    1: [["0", "1", "2", "3", "4", "5"], ["6", "7", "8", "9"], ["10", "11", "12", "13"], ["14", "15", "16", "17", "18"]],
    2: [["19", "20", "21", "22"], ["23", "24", "25"], ["26", "27", "28"], ["29", "30", "31", "32"]],
    3: [[str(n) for n in range(33, 40)], [str(n) for n in range(40, 46)], [str(n) for n in range(46, 51)], [str(n) for n in range(51, 55)]],
    4: [["55", "56", "57", "58"], ["59", "60", "61"], ["62", "63"], ["64", "65", "66"]],
    5: [["67", "68", "69", "70"], ["71", "72", "73", "74", "75"], ["76", "77", "78", "79", "80"]],
}
# Anzahl Notenzeilen je System
STAVES = {1: [2, 2, 2, 2], 2: [2, 3, 3, 3], 3: [2, 2, 2, 2], 4: [2, 2, 2, 2], 5: [2, 2, 2]}


def detect(path, p):
    im = np.array(Image.open(path).convert("L")) < 128
    H, W = im.shape
    rows = im.sum(1)
    ys = []
    for y in range(H):
        if rows[y] > 0.5 * W:
            if ys and y - ys[-1][-1] <= 1:
                ys[-1].append(y)
            else:
                ys.append([y])
    ys = [int(np.mean(g)) for g in ys]
    staves, cur = [], [ys[0]]
    for y in ys[1:]:
        if y - cur[-1] < 25:
            cur.append(y)
        else:
            staves.append((cur[0], cur[-1])); cur = [y]
    staves.append((cur[0], cur[-1]))
    xs = np.where(im[staves[0][0]])[0]
    x0, x1 = int(xs.min()), int(xs.max())

    def bars_for(sy):
        cols = [x for x in range(x0, x1 + 1) if all(im[a:b + 1, x].mean() > 0.97 for a, b in sy)]
        g = []
        for x in cols:
            if g and x - g[-1][-1] <= 14:  # Doppelstriche/Wiederholungen zusammenfassen
                g[-1].append(x)
            else:
                g.append([x])
        return [(gg[0], gg[-1]) for gg in g]

    systems, i = [], 0
    for n in STAVES[p]:
        systems.append(staves[i:i + n]); i += n
    assert i == len(staves), (p, len(staves))
    return W, H, x1, [(sy, bars_for(sy)) for sy in systems]


def main(d):
    out = {"dpi": DPI, "pages": []}
    for p in range(1, 6):
        W, H, xend, systems = detect(f"{d}/g-{p}.png", p)
        page = {"page": p, "systems": []}
        for si, (sy, bars) in enumerate(systems):
            nums = NUMBERS[p][si]
            # Bars: erster Eintrag = Systemanfang (Klammer); letzter = Systemende
            edges = [b for b in bars if b[0] > 120]  # Klammer am Anfang ignorieren
            start = 110
            if edges and edges[0][0] < 200:  # Wiederholungszeichen am Systemanfang
                start = edges.pop(0)[1]
            starts = [start] + [b[1] for b in edges[:-1]]
            ends = [b[0] for b in edges]
            if len(ends) != len(nums):
                # falsche Kandidaten: so lange kleinste Takte zusammenlegen ist riskant -> Fehler melden
                raise SystemExit(f"Seite {p} System {si+1}: {len(ends)} Takte erkannt, {len(nums)} erwartet: {edges}")
            page["systems"].append({
                "staves": [[round(a * K, 2), round(b * K, 2)] for a, b in sy],
                "measures": [{"n": n, "x0": round(s * K, 2), "x1": round(e * K, 2)} for n, s, e in zip(nums, starts, ends)],
            })
        out["pages"].append(page)
    json.dump(out, open("seed/scoremap.json", "w"), indent=1)
    print("ok")


if __name__ == "__main__":
    main(sys.argv[1])
