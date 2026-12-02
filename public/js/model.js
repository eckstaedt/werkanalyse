// Gemeinsame Hilfsfunktionen: Geometrie, Dokument, Taktkarte.
export const GAP = 24; // Abstand zwischen Seiten (PDF-Punkte)

export function uid(prefix = 'x') {
  return prefix + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
}
export function newRev() {
  newRev.seq = ((newRev.seq || 0) + 1) % 1000;
  return Date.now() * 1000 + newRev.seq;
}

export const COLGAP = 160; // Abstand zwischen den Partituren (Spalten)

// Partituren als Spalten nebeneinander, Seiten jeweils untereinander.
// columns: [{ id, name, sizes: [{w, h}] }]  ->  Seiten werden global durchnummeriert (1..N)
export function layoutColumns(columns) {
  const pages = [], cols = [];
  let x = 0, height = 0;
  for (const c of columns) {
    let y = 0;
    const w = Math.max(...c.sizes.map((s) => s.w));
    const first = pages.length + 1;
    for (const s of c.sizes) {
      pages.push({ n: pages.length + 1, col: cols.length, w: s.w, h: s.h, x, y });
      y += s.h + GAP;
    }
    cols.push({ id: c.id, name: c.name, x, w, h: y - GAP, first, count: c.sizes.length });
    height = Math.max(height, y - GAP);
    x += w + COLGAP;
  }
  return { pages, columns: cols, width: x - COLGAP, height };
}

export function columnAt(layout, gx) {
  let best = layout.columns[0], bd = Infinity;
  for (const c of layout.columns) {
    const d = gx < c.x ? c.x - gx : gx > c.x + c.w ? gx - c.x - c.w : 0;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

export function pageAt(layout, gx, gy) {
  const col = columnAt(layout, gx);
  const pages = layout.pages.slice(col.first - 1, col.first - 1 + col.count);
  for (const p of pages) if (gy < p.y + p.h + GAP / 2) return p;
  return pages[pages.length - 1];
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
// smap = { id, pages: [{ page (global), systems }], byPage: Map }
export function prepareMap(raw, firstPage, id) {
  if (!raw) return null;
  const pages = raw.pages.map((p) => ({ ...p, page: p.page + firstPage - 1 }));
  return { id, pages, byPage: new Map(pages.map((p) => [p.page, p])) };
}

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
  if (voice === 'alle' || st.length > 3) return [st[0][0] - 16, st[st.length - 1][1] + 16];
  if (st.length === 2) return { S: upper(0), A: lower(0), T: upper(1), B: lower(1), SA: full(0), TB: full(1) }[voice];
  return { S: full(0), A: full(1), T: upper(2), B: lower(2), SA: [st[0][0] - pad, st[1][1] + pad], TB: full(2) }[voice];
}
const sysOf = (map, g) => map.byPage.get(g.page).systems[g.si];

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
  const span = map && measureSpan(map, a, b);
  if (!span) return null;
  return span.map((g) => {
    const [y0, y1] = voiceBand(sysOf(map, g), voice);
    return { id: uid('s'), type: 'rect', page: g.page, x: g.x0, y: y0, w: g.x1 - g.x0, h: y1 - y0 };
  });
}

export function measureCam(map, layout, a, b) {
  const span = map && measureSpan(map, a, b);
  if (!span) return null;
  const rects = span.map((g) => {
    const [y0, y1] = voiceBand(sysOf(map, g), 'alle');
    const pg = layout.pages[g.page - 1];
    return { x: pg.x + g.x0, y: pg.y + y0 - 8, w: g.x1 - g.x0, h: y1 - y0 + 24 };
  });
  return padRect(unionRect(rects), 10);
}

// Vordefinierte Ausschnitte: ganze Seiten und (bei mehreren Systemen pro Seite) einzelne Systeme
export function autoViews(maps, layout) {
  const views = [];
  layout.columns.forEach((col, ci) => {
    const map = maps[ci];
    for (let n = col.first; n < col.first + col.count; n++) {
      const pg = layout.pages[n - 1];
      const local = n - col.first + 1;
      const mp = map && map.byPage.get(n);
      const ms = mp ? mp.systems.flatMap((s) => s.measures) : [];
      const range = ms.length ? ` (T. ${ms[0].n}–${ms[ms.length - 1].n})` : '';
      views.push({ id: `${col.id}-p${local}`, group: `${col.name} · Seite ${local}`, name: `Seite ${local} ganz${range}`, cam: { x: pg.x, y: pg.y, w: pg.w, h: pg.h }, kind: 'page', col: col.id });
      if (!mp || mp.systems.length < 2) continue;
      mp.systems.forEach((s, si) => {
        const m = s.measures;
        const [y0, y1] = voiceBand(s, 'alle');
        views.push({
          id: `${col.id}-p${local}-s${si + 1}`, group: `${col.name} · Seite ${local}`, kind: 'system', col: col.id,
          name: `System ${si + 1} (T. ${m[0].n}–${m[m.length - 1].n})`,
          cam: padRect({ x: pg.x + m[0].x0, y: pg.y + y0 - 10, w: m[m.length - 1].x1 - m[0].x0, h: y1 - y0 + 30 }, 8),
        });
      });
    }
  });
  return views;
}
