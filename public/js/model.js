// Gemeinsame Hilfsfunktionen: Geometrie, Dokument, Taktkarte.
export const GAP = 24; // Abstand zwischen Seiten (PDF-Punkte)

export function uid(prefix = 'x') {
  return prefix + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
}
export function newRev() {
  newRev.seq = ((newRev.seq || 0) + 1) % 1000;
  return Date.now() * 1000 + newRev.seq;
}

// Seiten untereinander anordnen
export function layoutPages(sizes) {
  let y = 0;
  const pages = sizes.map((s, i) => {
    const p = { n: i + 1, w: s.w, h: s.h, x: 0, y };
    y += s.h + GAP;
    return p;
  });
  const width = Math.max(...sizes.map((s) => s.w));
  return { pages, width, height: y - GAP };
}

export function pageAt(layout, gy) {
  for (const p of layout.pages) if (gy < p.y + p.h + GAP / 2) return p;
  return layout.pages[layout.pages.length - 1];
}

export function shapeBBox(shape, layout) {
  const pg = layout.pages[shape.page - 1] || layout.pages[0];
  if (shape.type === 'pen') {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of shape.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const r = (shape.width || 2) / 2;
    return { x: pg.x + x0 - r, y: pg.y + y0 - r, w: x1 - x0 + 2 * r, h: y1 - y0 + 2 * r };
  }
  return { x: pg.x + shape.x, y: pg.y + shape.y, w: shape.w, h: shape.h };
}

export function unionRect(rects) {
  if (!rects.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function padRect(r, pad, minW = 0, minH = 0) {
  let { x, y, w, h } = r;
  x -= pad; y -= pad; w += 2 * pad; h += 2 * pad;
  if (w < minW) { x -= (minW - w) / 2; w = minW; }
  if (h < minH) { y -= (minH - h) / 2; h = minH; }
  return { x, y, w, h };
}

// Ausschnitt so erweitern, dass er das Seitenverhältnis des Bildschirms hat (was das Publikum wirklich sieht)
export function fitToAspect(r, aspect) {
  const a = r.w / r.h;
  if (a > aspect) { const h = r.w / aspect; return { x: r.x, y: r.y - (h - r.h) / 2, w: r.w, h }; }
  const w = r.h * aspect; return { x: r.x - (w - r.w) / 2, y: r.y, w, h: r.h };
}

export function pageRect(layout, n) {
  const p = layout.pages[n - 1];
  return { x: p.x, y: p.y, w: p.w, h: p.h };
}

// ---------- Dokument ----------
export function* iterPoints(doc) {
  for (const sec of doc.sections) for (const cat of sec.categories) for (const point of cat.points) yield { sec, cat, point };
}
export function findPoint(doc, id) {
  for (const it of iterPoints(doc)) if (it.point.id === id) return it;
  return null;
}
export function findCategory(doc, id) {
  for (const sec of doc.sections) for (const cat of sec.categories) if (cat.id === id) return { sec, cat };
  return null;
}
export function pointColor(point, cat) {
  return point.color || cat.color || '#e53935';
}
export function visState(points) {
  if (!points.length) return 'empty';
  const v = points.filter((p) => p.visible).length;
  return v === 0 ? 'off' : v === points.length ? 'on' : 'some';
}

// ---------- Taktkarte ----------
export function measureOrder(map) {
  const out = [];
  if (!map) return out;
  for (const p of map.pages) p.systems.forEach((s, si) => s.measures.forEach((m) => out.push({ n: m.n, page: p.page, si, m })));
  return out;
}

export const VOICES = [
  ['alle', 'Alle Stimmen (System)'], ['S', 'Sopran'], ['A', 'Alt'], ['T', 'Tenor'], ['B', 'Bass'],
  ['SA', 'Sopran + Alt'], ['TB', 'Tenor + Bass'],
];

export function voiceBand(system, voice) {
  const st = system.staves, pad = 12;
  const full = (i) => [st[i][0] - pad, st[i][1] + pad];
  const upper = (i) => [st[i][0] - pad, (st[i][0] + st[i][1]) / 2 + 3];
  const lower = (i) => [(st[i][0] + st[i][1]) / 2 - 3, st[i][1] + pad];
  if (voice === 'alle') return [st[0][0] - 16, st[st.length - 1][1] + 16];
  if (st.length === 2) return { S: upper(0), A: lower(0), T: upper(1), B: lower(1), SA: full(0), TB: full(1) }[voice];
  return { S: full(0), A: full(1), T: upper(2), B: lower(2), SA: [st[0][0] - pad, st[1][1] + pad], TB: full(2) }[voice];
}

// Takte "a" bis "b" -> Liste {page, si, x0, x1}
export function measureSpan(map, a, b) {
  const order = measureOrder(map);
  const i = order.findIndex((o) => o.n === String(a).trim());
  const j = order.findIndex((o) => o.n === String(b).trim());
  if (i < 0 || j < 0) return null;
  const [lo, hi] = i <= j ? [i, j] : [j, i];
  const groups = new Map();
  for (const o of order.slice(lo, hi + 1)) {
    const k = o.page + ':' + o.si;
    const g = groups.get(k) || { page: o.page, si: o.si, x0: o.m.x0, x1: o.m.x1 };
    g.x0 = Math.min(g.x0, o.m.x0); g.x1 = Math.max(g.x1, o.m.x1);
    groups.set(k, g);
  }
  return [...groups.values()];
}

export function measureShapes(map, a, b, voice) {
  const span = measureSpan(map, a, b);
  if (!span) return null;
  return span.map((g) => {
    const [y0, y1] = voiceBand(map.pages[g.page - 1].systems[g.si], voice);
    return { id: uid('s'), type: 'rect', page: g.page, x: g.x0, y: y0, w: g.x1 - g.x0, h: y1 - y0 };
  });
}

export function measureCam(map, layout, a, b) {
  const span = measureSpan(map, a, b);
  if (!span) return null;
  const rects = span.map((g) => {
    const s = map.pages[g.page - 1].systems[g.si];
    const [y0, y1] = voiceBand(s, 'alle');
    const pg = layout.pages[g.page - 1];
    return { x: pg.x + g.x0, y: pg.y + y0 - 8, w: g.x1 - g.x0, h: y1 - y0 + 24 };
  });
  return padRect(unionRect(rects), 10);
}

// Vordefinierte Ausschnitte: ganze Seiten und einzelne Systeme
export function autoViews(map, layout) {
  const views = [];
  for (const pg of layout.pages) {
    views.push({ id: 'page' + pg.n, name: `Seite ${pg.n} (ganz)`, cam: { x: pg.x, y: pg.y, w: pg.w, h: pg.h }, kind: 'page' });
    const mp = map && map.pages[pg.n - 1];
    if (!mp) continue;
    mp.systems.forEach((s, si) => {
      const ms = s.measures;
      const first = ms[0].n, last = ms[ms.length - 1].n;
      const [y0, y1] = voiceBand(s, 'alle');
      views.push({
        id: `sys${pg.n}_${si}`, name: `Seite ${pg.n} · System ${si + 1} (T. ${first}–${last})`, kind: 'system',
        cam: padRect({ x: pg.x + ms[0].x0, y: pg.y + y0 - 10, w: ms[ms.length - 1].x1 - ms[0].x0, h: y1 - y0 + 30 }, 8),
      });
    });
  }
  return views;
}
