"""Erzeugt seed/project.json (vorbereitete Markierungen) aus seed/scoremap.json.

Aufruf: python3 tools/build_seed.py
Die Logik für Stimmen/Takte entspricht public/js/scoremap.js.
"""
import json, itertools

MAP = json.load(open("seed/scoremap.json"))
_ids = itertools.count(1)


def nid(prefix):
    return f"{prefix}{next(_ids)}"


def order():
    out = []
    for p in MAP["pages"]:
        for si, s in enumerate(p["systems"]):
            for m in s["measures"]:
                out.append((m["n"], p["page"], si, m))
    return out


ORDER = order()


def voice_band(system, voice):
    st = system["staves"]
    pad = 12
    def full(i):
        return st[i][0] - pad, st[i][1] + pad
    def upper(i):
        a, b = st[i]; return a - pad, (a + b) / 2 + 3
    def lower(i):
        a, b = st[i]; return (a + b) / 2 - 3, b + pad
    if voice == "alle":
        return st[0][0] - 16, st[-1][1] + 16
    if len(st) == 2:
        return {"S": upper(0), "A": lower(0), "T": upper(1), "B": lower(1), "SA": full(0), "TB": full(1)}[voice]
    return {"S": full(0), "A": full(1), "T": upper(2), "B": lower(2), "SA": (st[0][0] - pad, st[1][1] + pad), "TB": full(2)}[voice]


def measure_rects(a, b, voice):
    names = [o[0] for o in ORDER]
    i, j = names.index(str(a)), names.index(str(b))
    groups = {}
    for n, page, si, m in ORDER[i:j + 1]:
        g = groups.setdefault((page, si), [m["x0"], m["x1"]])
        g[0] = min(g[0], m["x0"]); g[1] = max(g[1], m["x1"])
    rects = []
    for (page, si), (x0, x1) in groups.items():
        y0, y1 = voice_band(MAP["pages"][page - 1]["systems"][si], voice)
        rects.append({"id": nid("s"), "type": "rect", "page": page, "x": round(x0, 2), "y": round(y0, 2), "w": round(x1 - x0, 2), "h": round(y1 - y0, 2)})
    return rects


def rect(page, x0, y0, x1, y1, pad=4):
    return {"id": nid("s"), "type": "rect", "page": page, "x": x0 - pad, "y": y0 - pad, "w": x1 - x0 + 2 * pad, "h": y1 - y0 + 2 * pad}


def point(name, shapes=(), text="", note="", color=None, style="fill"):
    return {"id": nid("p"), "name": name, "visible": False, "color": color, "style": style, "showLabel": True,
            "text": text, "note": note, "shapes": list(shapes)}


def cat(name, color, points=(), note=""):
    return {"id": nid("c"), "name": name, "color": color, "note": note, "points": list(points)}


def section(title, cats):
    return {"id": nid("sec"), "title": title, "categories": cats}


p1 = MAP["pages"][0]["systems"]
lyrics_page1 = []
for s in p1:
    (a0, a1), (b0, b1) = s["staves"]
    lyrics_page1.append({"id": nid("s"), "type": "rect", "page": 1, "x": 39.6, "y": a1 + 14, "w": 526.7, "h": b0 - a1 - 22})

# Schlachter 2000 – vor der Präsentation bitte mit der gedruckten Bibel gegenprüfen
OFFB = ("1 Und ich sah einen neuen Himmel und eine neue Erde; denn der erste Himmel und die erste Erde sind vergangen, "
        "und das Meer gibt es nicht mehr.\n"
        "2 Und ich, Johannes, sah die heilige Stadt, das neue Jerusalem, von Gott aus dem Himmel herabsteigen, "
        "zubereitet wie eine für ihren Bräutigam geschmückte Braut.\n"
        "3 Und ich hörte eine laute Stimme aus dem Himmel sagen: Siehe, das Zelt Gottes bei den Menschen! "
        "Und er wird bei ihnen wohnen, und sie werden sein Volk sein, und Gott selbst wird bei ihnen sein, ihr Gott.\n"
        "4 Und Gott wird abwischen alle Tränen von ihren Augen, und der Tod wird nicht mehr sein, "
        "weder Leid noch Geschrei noch Schmerz wird mehr sein; denn das Erste ist vergangen.\n"
        "— Offenbarung 21,1–4 (Schlachter 2000)")

sys1 = p1[0]["staves"]
p3s1 = MAP["pages"][2]["systems"][0]["staves"]

doc = {
    "version": 1,
    "title": "21. Ich sah einen neuen Himmel",
    "sections": [
        section("1 · Ersteindruck", [
            cat("Titel", "#e53935", [point("Titel", [rect(1, 148.3, 43.2, 446.8, 58.0)])]),
            cat("Komponist", "#fb8c00", [point("Julius Dahlöf", [rect(1, 507.6, 82.1, 567.4, 89.3)])]),
            cat("Text", "#fdd835", [point("Liedtext (Offb 21)", lyrics_page1, style="outline")]),
            cat("Tonart", "#8e24aa", [
                point("C-Dur · 4/4 · Andante", [rect(1, 38, sys1[0][0] - 26, 72, sys1[1][1] + 6)]),
                point("Wechsel nach F-Dur (T. 39)", [rect(3, 456, p3s1[0][0] - 8, 484, p3s1[1][1] + 8)]),
            ]),
        ]),
        section("2 · Geistliche Botschaft", [
            cat("Schriftstelle", "#00897b", [point("Offenbarung 21,1–4", [], text=OFFB)]),
        ]),
        section("3 · Partitur kennenlernen", [
            cat("Stimmen singen", "#1e88e5", [
                point("Tenor T. 16–20", measure_rects(16, 20, "T"), color="#1e88e5"),
                point("Sopran T. 44–47", measure_rects(44, 47, "S"), color="#d81b60"),
                point("Alt T. 54–57", measure_rects(54, 57, "A"), color="#43a047"),
                point("Bass T. 58–65", measure_rects(58, 65, "B"), color="#6d4c41"),
            ]),
            cat("Schwere Stellen", "#f4511e", [], note="Vor Ort markieren"),
            cat("Atempausen", "#00acc1", [
                point("Alle T. 9–15", measure_rects(9, 15, "alle"), style="outline"),
                point("T. 16", measure_rects(16, 16, "alle"), style="outline"),
                point("T. 28–32", measure_rects(28, 32, "alle"), style="outline"),
                point("Atemzeichen", [], note="Mit dem Werkzeug ’ Atem (Taste T) setzen"),
            ], note="Stellen komplett markiert – Atemzeichen vor Ort setzen"),
            cat("Orchesterpartitur – besondere Stellen", "#5e35b1", [],
                note="Orchesterpartitur rechts neben der Chorpartitur; eigene Taktzählung (T. 1–92, mit Vorspiel)"),
            cat("Harmonische Analyse", "#c0ca33", [point("Takt 14", measure_rects(14, 14, "alle"))]),
        ]),
        section("4 · Phrasierung", [
            cat("Phrasierung", "#3949ab", [], note="Jeder macht seine fertig"),
        ]),
        section("5 · Interpretationsplan", [
            cat("Dynamik", "#e53935", []),
            cat("Agogik", "#fb8c00", []),
            cat("Aussprache", "#00897b", []),
            cat("Charakter", "#8e24aa", [], note="Stelle 2× wiederholen"),
        ]),
        section("6 · Dirigierplan", [
            cat("Dirigierplan", "#546e7a", []),
        ]),
        section("7 · Probenplanung", [
            cat("Probenplanung", "#6d4c41", [point("Probenplan", [], text=(
                "Anzahl Proben: …\n"
                "Generalprobe: …\n"
                "Zeitplanung: …"))]),
        ]),
        section("Vor Ort", [
            cat("Spontan", "#ff1744", []),
        ]),
    ],
    "views": [],
}
json.dump(doc, open("seed/project.json", "w"), ensure_ascii=False, indent=1)
print("ok")
