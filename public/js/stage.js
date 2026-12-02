// Stage: zeigt die Partitur mit Markierungen in einem Ausschnitt ("Kamera").
// Wird für das Publikum, die Live-Vorschau und den Editor des Redners verwendet.
import { iterPoints, pointColor, shapeBBox, fitToAspect, unionRect } from './model.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
// Musikalische Zeichen im Einheitsquadrat (0..1)
export const GLYPHS = {
  // Atemzeichen (Komma)
  breath: 'M0.56 0C0.82 0 0.95 0.22 0.9 0.48C0.84 0.78 0.58 0.98 0.3 1.06L0.26 0.97C0.46 0.88 0.6 0.74 0.64 0.56C0.6 0.6 0.53 0.62 0.46 0.62C0.3 0.62 0.2 0.5 0.2 0.33C0.2 0.14 0.35 0 0.56 0Z',
  // Zäsur (//)
  caesura: 'M0.08 1L0.4 0L0.52 0L0.2 1ZM0.48 1L0.8 0L0.92 0L0.6 1Z',
  // Atemzeichen als Häkchen (V)
  tick: 'M0.05 0.1L0.18 0.05L0.5 0.82L0.82 0.05L0.95 0.1L0.56 1L0.44 1Z',
};
// Anker der Beschriftung: erste Form in Leserichtung (Seite, dann Zeile von oben, dann von links)
function firstInReadingOrder(boxes) {
  const page = Math.min(...boxes.map((b) => b.page));
  const onPage = boxes.filter((b) => b.page === page);
  const top = onPage.reduce((a, b) => (b.y < a.y ? b : a));
  const row = onPage.filter((b) => b.y < top.y + top.h && b.y + b.h > top.y);
  return row.reduce((a, b) => (b.x < a.x ? b : a));
}
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class Stage {
  constructor(el, score, opts = {}) {
    this.el = el;
    this.score = score;
    this.opts = { hires: true, ghost: false, labels: true, cards: true, animMs: 550, margin: 0.03, ...opts };
    this.t = { s: 1, tx: 0, ty: 0 };
    this.doc = null;
    this.selected = null;
    this.blackout = false;
    el.classList.add('stage');
    el.innerHTML = '';

    const L = score.layout;
    this.base = this.mk('div', 'world base');
    this.base.style.width = L.width + 'px'; this.base.style.height = L.height + 'px';
    for (const pg of L.pages) {
      const img = document.createElement('img');
      img.className = 'page'; img.draggable = false;
      Promise.resolve(score.images[pg.n - 1]).then((u) => { img.src = u; });
      Object.assign(img.style, { left: pg.x + 'px', top: pg.y + 'px', width: pg.w + 'px', height: pg.h + 'px' });
      this.base.appendChild(img);
    }
    for (const col of L.columns || []) {
      if ((L.columns || []).length < 2) break;
      const t = document.createElement('div');
      t.className = 'col-title'; t.textContent = col.name;
      Object.assign(t.style, { left: col.x + 'px', top: '-30px', width: col.w + 'px' });
      this.base.appendChild(t);
    }
    this.hiresLayer = this.mk('div', 'hires');
    this.over = this.mk('div', 'world over');
    this.svg = svg('svg', { width: L.width, height: L.height, viewBox: `0 0 ${L.width} ${L.height}` });
    this.marks = svg('g'); this.ui = svg('g', { class: 'ui' });
    this.svg.append(this.marks, this.ui);
    this.labels = document.createElement('div'); this.labels.className = 'labels';
    this.over.append(this.svg, this.labels);
    this.cards = this.mk('div', 'cards');
    this.black = this.mk('div', 'blackout');
    this.status = this.mk('div', 'stage-status');

    this.ro = new ResizeObserver(() => this.onResize());
    this.ro.observe(el);
    this.camTarget = null;
  }

  mk(tag, cls) { const e = document.createElement(tag); e.className = cls; this.el.appendChild(e); return e; }
  get vw() { return this.el.clientWidth; }
  get vh() { return this.el.clientHeight; }

  onResize() {
    this.el.style.setProperty('--u', (this.vw / 100) + 'px');
    if (this.camTarget) this.setCamera(this.camTarget, false); else this.apply();
    if (this.opts.onResize) this.opts.onResize();
  }

  // ---------- Kamera ----------
  camTransform(r) {
    const m = this.opts.margin;
    const vw = this.vw, vh = this.vh;
    const s = Math.min(vw * (1 - 2 * m) / r.w, vh * (1 - 2 * m) / r.h);
    return { s, tx: vw / 2 - (r.x + r.w / 2) * s, ty: vh / 2 - (r.y + r.h / 2) * s };
  }
  setCamera(r, animate = true) {
    if (!r) { const p = this.score.layout.pages[0]; r = { x: p.x, y: p.y, w: p.w, h: p.h }; }
    this.camTarget = r;
    if (!this.vw || !this.vh) return;
    const to = this.camTransform(r);
    if (!animate || this.opts.animMs <= 0) { this.setTransform(to); return; }
    const from = { ...this.t }, t0 = performance.now(), dur = this.opts.animMs;
    cancelAnimationFrame(this.raf);
    // Zoom im logarithmischen Raum interpolieren, wirkt natürlicher
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur), e = ease(k);
      const s = Math.exp(Math.log(from.s) + (Math.log(to.s) - Math.log(from.s)) * e);
      // Mittelpunkt in Weltkoordinaten interpolieren
      const cx0 = (this.vw / 2 - from.tx) / from.s, cy0 = (this.vh / 2 - from.ty) / from.s;
      const cx1 = (this.vw / 2 - to.tx) / to.s, cy1 = (this.vh / 2 - to.ty) / to.s;
      const cx = cx0 + (cx1 - cx0) * e, cy = cy0 + (cy1 - cy0) * e;
      this.setTransform({ s, tx: this.vw / 2 - cx * s, ty: this.vh / 2 - cy * s }, k < 1);
      if (k < 1) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  setTransform(t, moving = false) {
    this.t = { ...t };
    this.apply(moving);
  }
  apply(moving = false) {
    const { s, tx, ty } = this.t;
    const tr = `translate(${tx}px, ${ty}px) scale(${s})`;
    this.base.style.transform = tr;
    this.over.style.transform = tr;
    this.over.style.setProperty('--k', String(1 / s));
    this.over.style.setProperty('--sw', String(1 / s));
    if (this.opts.hires) {
      this.hiresLayer.style.opacity = '0';
      clearTimeout(this.hiresTimer);
      this.hiresTimer = setTimeout(() => this.renderHires(), moving ? 250 : 120);
    }
    if (this.opts.labels) {
      clearTimeout(this.labelTimer);
      this.labelTimer = setTimeout(() => this.layoutLabels(), moving ? 200 : 0);
    }
    if (this.opts.onTransform) this.opts.onTransform(this.t);
  }
  // sichtbarer Bereich in Weltkoordinaten
  viewRect() {
    const { s, tx, ty } = this.t;
    return { x: -tx / s, y: -ty / s, w: this.vw / s, h: this.vh / s };
  }
  toWorld(clientX, clientY) {
    const b = this.el.getBoundingClientRect();
    return { x: (clientX - b.left - this.t.tx) / this.t.s, y: (clientY - b.top - this.t.ty) / this.t.s };
  }

  // Scharfes Nachrendern des sichtbaren Bereichs in Bildschirmauflösung
  async renderHires() {
    const token = (this.hiresToken = (this.hiresToken || 0) + 1);
    for (const t of this.hiresTasks || []) try { t.cancel(); } catch { /* egal */ }
    this.hiresTasks = [];
    const dpr = window.devicePixelRatio || 1;
    const { s, tx, ty } = this.t;
    if (s * dpr <= 2.6) { this.hiresLayer.replaceChildren(); return; } // Grundbild reicht
    const vr = this.viewRect();
    const canvases = [];
    for (const pg of this.score.layout.pages) {
      const ix0 = Math.max(vr.x, pg.x), iy0 = Math.max(vr.y, pg.y);
      const ix1 = Math.min(vr.x + vr.w, pg.x + pg.w), iy1 = Math.min(vr.y + vr.h, pg.y + pg.h);
      if (ix1 <= ix0 || iy1 <= iy0) continue;
      let scale = s * dpr;
      const maxPx = 16e6;
      const px = (ix1 - ix0) * (iy1 - iy0) * scale * scale;
      if (px > maxPx) scale *= Math.sqrt(maxPx / px);
      const page = this.score.pages[pg.n - 1];
      const lx = ix0 - pg.x, ly = iy0 - pg.y;
      const vp = page.getViewport({ scale, offsetX: -lx * scale, offsetY: -ly * scale });
      const c = document.createElement('canvas');
      c.width = Math.ceil((ix1 - ix0) * scale); c.height = Math.ceil((iy1 - iy0) * scale);
      Object.assign(c.style, { left: (tx + ix0 * s) + 'px', top: (ty + iy0 * s) + 'px', width: ((ix1 - ix0) * s) + 'px', height: ((iy1 - iy0) * s) + 'px' });
      const task = page.render({ canvasContext: c.getContext('2d'), viewport: vp });
      this.hiresTasks.push(task);
      canvases.push(task.promise.then(() => c));
    }
    try {
      const done = await Promise.all(canvases);
      if (token !== this.hiresToken) return;
      this.hiresLayer.replaceChildren(...done);
      this.hiresLayer.style.opacity = '1';
    } catch { /* abgebrochen */ }
  }

  // ---------- Markierungen ----------
  setDoc(doc) { this.doc = doc; this.renderMarks(); }
  setSelected(pointId, shapeId) { this.selected = pointId; this.selectedShape = shapeId; this.renderMarks(); }
  setBlackout(on) { this.blackout = on; this.black.classList.toggle('on', !!on); }
  setStatus(text) { this.status.textContent = text || ''; this.status.classList.toggle('on', !!text); }

  renderMarks() {
    const doc = this.doc;
    this.marks.replaceChildren();
    this.labels.replaceChildren();
    const cards = [];
    if (!doc) return;
    const L = this.score.layout;
    for (const { cat, point } of iterPoints(doc)) {
      const show = point.visible || (this.opts.ghost);
      if (!show) continue;
      const color = pointColor(point, cat);
      const ghost = !point.visible;
      const sel = point.id === this.selected;
      const g = svg('g', { class: 'mark' + (ghost ? ' ghost' : '') + (sel ? ' sel' : ''), 'data-point': point.id });
      g.style.setProperty('--c', color);
      for (const sh of point.shapes) {
        const pg = L.pages[sh.page - 1];
        if (!pg) continue;
        let e;
        const fill = point.style === 'outline' ? 'none' : color;
        if (sh.type === 'rect') {
          e = svg('rect', { x: pg.x + sh.x, y: pg.y + sh.y, width: sh.w, height: sh.h, rx: Math.min(3, sh.w / 4), fill, class: 'shape' });
        } else if (sh.type === 'ellipse') {
          e = svg('ellipse', { cx: pg.x + sh.x + sh.w / 2, cy: pg.y + sh.y + sh.h / 2, rx: sh.w / 2, ry: sh.h / 2, fill, class: 'shape' });
        } else if (sh.type === 'symbol') {
          e = svg('path', { d: GLYPHS[sh.glyph] || GLYPHS.breath, class: 'symbol', fill: color,
            transform: `translate(${pg.x + sh.x} ${pg.y + sh.y}) scale(${sh.w} ${sh.h})` });
        } else if (sh.type === 'pen') {
          e = svg('polyline', { points: sh.pts.map(([x, y]) => `${pg.x + x},${pg.y + y}`).join(' '), class: 'pen', 'stroke-width': sh.width || 2 });
        }
        if (!e) continue;
        e.setAttribute('data-shape', sh.id);
        if (sh.id === this.selectedShape) e.classList.add('selshape');
        g.appendChild(e);
      }
      this.marks.appendChild(g);
      if (this.opts.labels && point.showLabel && point.shapes.length && point.name) {
        const b = firstInReadingOrder(point.shapes.map((sh) => ({ page: sh.page, ...shapeBBox(sh, L) })));
        const wrap = document.createElement('div');
        wrap.className = 'label-anchor' + (ghost ? ' ghost' : '');
        Object.assign(wrap.style, { left: b.x + 'px', top: b.y + 'px' });
        const lab = document.createElement('div');
        lab.className = 'label'; lab.textContent = point.name; lab.style.background = color;
        wrap.appendChild(lab);
        this.labels.appendChild(wrap);
      }
      if (this.opts.cards && point.visible && point.text && point.text.trim()) cards.push({ point, color });
    }
    this.renderCards(cards);
    this.layoutLabels();
  }

  // Beschriftungen, die sich auf dem Bildschirm überdecken, nach oben stapeln
  layoutLabels() {
    const items = [...this.labels.querySelectorAll('.label')];
    for (const el of items) el.style.transform = '';
    const boxes = items.map((el) => ({ el, r: el.getBoundingClientRect() })).filter((x) => x.r.width);
    boxes.sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
    const placed = [];
    for (const b of boxes) {
      let dy = 0;
      for (let guard = 0; guard < 8; guard++) {
        const top = b.r.top - dy, bottom = b.r.bottom - dy;
        const hit = placed.find((p) => b.r.left < p.right && b.r.right > p.left && top < p.bottom && bottom > p.top);
        if (!hit) break;
        dy = b.r.bottom - hit.top + 2;
      }
      if (dy) b.el.style.transform = `translateY(${-dy}px)`;
      placed.push({ left: b.r.left, right: b.r.right, top: b.r.top - dy, bottom: b.r.bottom - dy });
    }
  }

  renderCards(cards) {
    this.cards.replaceChildren();
    this.cards.classList.toggle('on', cards.length > 0);
    for (const { point, color } of cards) {
      const c = document.createElement('div');
      c.className = 'card'; c.style.setProperty('--c', color);
      const h = document.createElement('h2'); h.textContent = point.name;
      c.appendChild(h);
      for (const line of point.text.split('\n')) {
        const p = document.createElement('p');
        const m = line.match(/^(\d+)\s(.*)$/);
        if (m) { const sup = document.createElement('sup'); sup.textContent = m[1]; p.append(sup, ' ' + m[2]); } else p.textContent = line;
        c.appendChild(p);
      }
      this.cards.appendChild(c);
    }
  }

  // Bereich, den ein Bildschirm mit Seitenverhältnis "aspect" bei Kamera r zeigt
  static visibleFor(r, aspect, margin = 0.03) {
    const f = fitToAspect(r, aspect);
    const k = 1 / (1 - 2 * margin);
    return { x: f.x + f.w / 2 - (f.w * k) / 2, y: f.y + f.h / 2 - (f.h * k) / 2, w: f.w * k, h: f.h * k };
  }
}
