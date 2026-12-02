// Redner-Ansicht: vorbereiten, live ein-/ausblenden, vor Ort zeichnen.
import { loadScore } from './score.js';
import { Stage } from './stage.js';
import { connect, ensureLogin } from './sync.js';
import {
  uid, newRev, iterPoints, findPoint, findCategory, pointColor, visState, shapeBBox, unionRect, padRect,
  pageAt, columnAt, autoViews, measureShapes, measureCam, VOICES,
} from './model.js';

const $ = (id) => document.getElementById(id);
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k === 'value') e.value = v;
    else if (k === 'checked') e.checked = !!v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : String(kid));
  return e;
}
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2200);
}
const store = {
  get(k, d) { try { const v = localStorage.getItem('wa.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('wa.' + k, JSON.stringify(v)); } catch { /* egal */ } },
};

await ensureLogin('presenter');
const score = await loadScore();
const L = score.layout;
const VIEWS_AUTO = autoViews(score.maps, L);
const mapById = (id) => score.maps[score.scores.findIndex((s) => s.id === id)] || null;
const colById = (id) => L.columns.find((c) => c.id === id) || L.columns[0];

// ---------- Zustand ----------
let doc = { sections: [], views: [] };
let live = { rev: 0, cam: null, blackout: false };
let audience = { count: 0, size: null };
let sel = { point: null, shape: null };
let tool = 'select';
let past = [], future = [];
let pendingSync = false;
let initialized = false;
const collapsed = new Set(store.get('collapsed', []));
const opts = { ghost: store.get('ghost', true), autoShow: store.get('autoShow', true), follow: store.get('follow', false) };

const aspect = () => (audience.size && audience.size.w && audience.size.h ? audience.size.w / audience.size.h : 16 / 9);

// ---------- Stages ----------
const editor = new Stage($('editor'), score, { hires: true, ghost: opts.ghost, cards: false, animMs: 300, margin: 0.01, onTransform: () => drawUi() });
const preview = new Stage($('preview'), score, { hires: false, animMs: 400 });
editor.setTransform(fitColumn(L.columns[0], 0));

function fitColumn(col, worldY) {
  const s = editor.vw / (col.w + 16);
  return { s, tx: -(col.x - 8) * s, ty: -worldY * s + 8 };
}
function editorColumn() { const v = editor.viewRect(); return columnAt(L, v.x + v.w / 2); }
function sizePreview() {
  const outer = $('previewOuter');
  const w = outer.clientWidth;
  const hgt = Math.min(w / aspect(), 320);
  const pv = $('preview');
  pv.style.width = (hgt * aspect()) + 'px'; pv.style.height = hgt + 'px';
  $('aspectText').textContent = audience.size ? `${audience.size.w}×${audience.size.h}` : '16:9 (kein Publikum verbunden)';
}
new ResizeObserver(sizePreview).observe($('previewOuter'));

// ---------- Synchronisation ----------
const sync = connect({
  kind: 'presenter',
  onInit: (m) => {
    if (pendingSync && initialized) { sync.sendDoc(doc); sync.sendLive(live); pendingSync = false; toast('Offline-Änderungen übertragen'); }
    else { doc = m.doc; live = m.live; }
    initialized = true;
    renderAll(); applyLive(false);
  },
  onDoc: (d) => { doc = d; renderAll(); },
  onLive: (l) => { live = l; applyLive(true); },
  onAudience: (a) => { audience = a; $('audText').textContent = `Publikum: ${a.count}`; sizePreview(); drawUi(); },
  onStatus: (ok) => {
    $('conn').classList.toggle('ok', ok);
    $('connText').textContent = ok ? 'verbunden' : 'offline – Änderungen werden nachgereicht';
  },
  onAuthError: () => location.reload(),
});
// Falls Server nicht erreichbar: lokale Sicherung laden
setTimeout(() => {
  if (!initialized) {
    const backup = store.get('docBackup', null);
    if (backup) { doc = backup; initialized = true; pendingSync = true; renderAll(); toast('Offline: lokale Sicherung geladen'); }
  }
}, 4000);

function commit(fn, { undo = true } = {}) {
  if (undo) { past.push(JSON.stringify(doc)); if (past.length > 100) past.shift(); future = []; }
  fn(doc);
  doc.rev = newRev();
  if (!sync.sendDoc(doc)) pendingSync = true;
  store.set('docBackup', doc);
  renderAll();
}
function undo() {
  if (!past.length) return toast('Nichts rückgängig zu machen');
  future.push(JSON.stringify(doc)); doc = JSON.parse(past.pop());
  commit(() => {}, { undo: false });
}
function redo() {
  if (!future.length) return;
  past.push(JSON.stringify(doc)); doc = JSON.parse(future.pop());
  commit(() => {}, { undo: false });
}
function setLive(patch) {
  live = { ...live, ...patch, rev: newRev() };
  if (!sync.sendLive(live)) pendingSync = true;
  applyLive(true);
}
function applyLive(animate) {
  preview.setCamera(live.cam, animate);
  preview.setBlackout(live.blackout);
  $('btnBlackout').classList.toggle('active', !!live.blackout);
  const cs = document.getElementById('camScore');
  if (cs && live.cam) cs.value = columnAt(L, live.cam.x + live.cam.w / 2).id;
  if (opts.follow) editor.setCamera(Stage.visibleFor(live.cam || pageCam(1), editor.vw / editor.vh), animate);
  syncViewSelect();
  drawUi();
}
function pageCam(n) { const p = L.pages[n - 1]; return { x: p.x, y: p.y, w: p.w, h: p.h }; }

// ---------- Rendering ----------
function renderAll() {
  $('docTitle').textContent = doc.title || 'Werkanalyse';
  document.title = (doc.title || 'Werkanalyse') + ' – Redner';
  if (sel.point && !findPoint(doc, sel.point)) sel = { point: null, shape: null };
  editor.setSelected(sel.point, sel.shape);
  editor.setDoc(doc);
  preview.setDoc(doc);
  renderTree();
  renderViewSelect();
  drawUi();
  updateTargetInfo();
}

function updateTargetInfo() {
  const it = sel.point && findPoint(doc, sel.point);
  $('targetInfo').innerHTML = '';
  $('targetInfo').append(it
    ? h('span', {}, 'Zeichnet in: ', h('b', { style: { color: pointColor(it.point, it.cat) } }, it.point.name))
    : h('span', { class: 'muted' }, 'Zeichnet in: neue Markierung („Vor Ort“)'));
}

// ---------- Ausschnitte ----------
function allViews() { return [...VIEWS_AUTO, ...(doc.views || []).map((v) => ({ ...v, saved: true }))]; }
function renderViewSelect() {
  const s = $('viewSelect');
  const cur = s.value;
  s.replaceChildren(h('option', { value: '' }, '— Ausschnitt wählen —'));
  const groups = new Map();
  for (const v of VIEWS_AUTO) {
    if (!groups.has(v.group)) groups.set(v.group, h('optgroup', { label: v.group }));
    groups.get(v.group).append(h('option', { value: v.id }, v.name));
  }
  if ((doc.views || []).length) {
    const og = h('optgroup', { label: 'Gemerkt' });
    for (const v of doc.views) og.append(h('option', { value: v.id }, '★ ' + v.name));
    s.append(og);
  }
  for (const og of groups.values()) s.append(og);
  s.value = cur;
  syncViewSelect();
}
function sameCam(a, b) { return a && b && ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 0.5); }
function syncViewSelect() {
  const v = allViews().find((v) => sameCam(v.cam, live.cam));
  $('viewSelect').value = v ? v.id : '';
}
$('viewSelect').onchange = (e) => {
  const v = allViews().find((x) => x.id === e.target.value);
  if (!v) return;
  setLive({ cam: v.cam });
};
function stepSystem(dir) {
  const cam = live.cam || pageCam(1);
  const col = columnAt(L, cam.x + cam.w / 2);
  const inCol = VIEWS_AUTO.filter((v) => v.col === col.id);
  const systems = inCol.some((v) => v.kind === 'system') ? inCol.filter((v) => v.kind === 'system') : inCol;
  const cy = cam.y + cam.h / 2;
  let idx = systems.findIndex((v) => sameCam(v.cam, cam));
  if (idx < 0) {
    // nächstgelegenes System in Laufrichtung
    idx = dir > 0 ? systems.findIndex((v) => v.cam.y + v.cam.h / 2 > cy + 1) : findLastIndex(systems, (v) => v.cam.y + v.cam.h / 2 < cy - 1);
    if (idx < 0) return;
  } else idx += dir;
  if (idx < 0 || idx >= systems.length) return;
  setLive({ cam: systems[idx].cam });
}
function findLastIndex(a, f) { for (let i = a.length - 1; i >= 0; i--) if (f(a[i])) return i; return -1; }
$('camPrev').onclick = () => stepSystem(-1);
$('camNext').onclick = () => stepSystem(1);
$('camMeasures').onclick = showMeasures;
for (const id of ['camFrom', 'camTo']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') showMeasures(); });
function showMeasures() {
  const a = $('camFrom').value.trim(), b = $('camTo').value.trim() || a;
  const map = mapById($('camScore').value);
  if (!map) return toast('Keine Taktkarte für diese Partitur');
  const cam = measureCam(map, L, a, b);
  if (!cam) return toast(`Takt ${a}–${b} nicht gefunden`);
  setLive({ cam });
}
$('camEditorView').onclick = () => setLive({ cam: editor.viewRect() });
$('camSave').onclick = () => {
  const name = prompt('Name für diesen Ausschnitt:', 'Ausschnitt ' + ((doc.views || []).length + 1));
  if (!name) return;
  commit((d) => { d.views = d.views || []; d.views.push({ id: uid('v'), name, cam: live.cam || pageCam(1) }); });
  toast('Ausschnitt gemerkt');
};

// ---------- Baum (Abschnitte / Kategorien / Punkte) ----------
function eye(state, onclick, title) {
  const sym = { on: '👁', some: '◐', off: '–', empty: '·' }[state];
  return h('button', { class: 'eye ' + state, title: title || 'Ein-/Ausblenden', onclick: (e) => { e.stopPropagation(); onclick(); } }, sym);
}
function setAll(points, on) { for (const p of points) p.visible = on; }

function renderTree() {
  const tree = $('tree');
  const scroll = tree.scrollTop;
  tree.replaceChildren();
  doc.sections.forEach((sec, si) => {
    const secPoints = sec.categories.flatMap((c) => c.points);
    const st = visState(secPoints);
    const isCol = collapsed.has(sec.id);
    const secEl = h('div', { class: 'sec' + (isCol ? ' collapsed' : '') },
      h('div', { class: 'sec-head', onclick: () => { isCol ? collapsed.delete(sec.id) : collapsed.add(sec.id); store.set('collapsed', [...collapsed]); renderTree(); } },
        eye(st, () => commit((d) => setAll(d.sections[si].categories.flatMap((c) => c.points), st !== 'on')), 'Ganzen Abschnitt ein-/ausblenden'),
        h('span', { class: 'caret' }, isCol ? '▸' : '▾'),
        h('span', { class: 'sec-title' }, sec.title),
        h('button', { class: 'mini', title: 'Kategorie hinzufügen', onclick: (e) => { e.stopPropagation(); addCategory(si); } }, '+'),
        menuBtn([
          ['Umbenennen', () => { const t = prompt('Abschnitt:', sec.title); if (t) commit((d) => { d.sections[si].title = t; }); }],
          ['Nach oben', () => commit((d) => move(d.sections, si, -1))],
          ['Nach unten', () => commit((d) => move(d.sections, si, 1))],
          ['Löschen', () => { if (confirm(`Abschnitt „${sec.title}“ mit allen Markierungen löschen?`)) commit((d) => d.sections.splice(si, 1)); }],
        ])));
    if (!isCol) sec.categories.forEach((cat, ci) => secEl.append(renderCategory(sec, si, cat, ci)));
    tree.append(secEl);
  });
  tree.scrollTop = scroll;
}

function renderCategory(sec, si, cat, ci) {
  const st = visState(cat.points);
  const catEl = h('div', { class: 'cat' },
    h('div', { class: 'cat-head' },
      eye(st, () => commit((d) => setAll(d.sections[si].categories[ci].points, st !== 'on')), 'Ganze Farbe ein-/ausblenden'),
      h('input', { type: 'color', class: 'swatch', value: cat.color, title: 'Farbe der Kategorie', onchange: (e) => commit((d) => { d.sections[si].categories[ci].color = e.target.value; }) }),
      h('span', { class: 'cat-name', ondblclick: () => renameCat(si, ci) }, cat.name),
      h('span', { class: 'count' }, cat.points.length || ''),
      h('button', { class: 'mini', title: 'Punkt hinzufügen', onclick: () => addPoint(si, ci) }, '+ Punkt'),
      menuBtn([
        ['Umbenennen', () => renameCat(si, ci)],
        ['Notiz bearbeiten', () => { const t = prompt('Notiz (nur für dich):', cat.note || ''); if (t != null) commit((d) => { d.sections[si].categories[ci].note = t; }); }],
        ['Nach oben', () => commit((d) => move(d.sections[si].categories, ci, -1))],
        ['Nach unten', () => commit((d) => move(d.sections[si].categories, ci, 1))],
        ['Löschen', () => { if (confirm(`Kategorie „${cat.name}“ löschen?`)) commit((d) => d.sections[si].categories.splice(ci, 1)); }],
      ])),
    cat.note ? h('div', { class: 'note' }, cat.note) : null);
  cat.points.forEach((p, pi) => catEl.append(renderPoint(cat, si, ci, p, pi)));
  return catEl;
}

function renderPoint(cat, si, ci, p, pi) {
  const color = pointColor(p, cat);
  const isSel = sel.point === p.id;
  const row = h('div', { class: 'pt' + (isSel ? ' sel' : '') + (p.visible ? ' vis' : '') },
    h('div', { class: 'pt-row', onclick: () => selectPoint(isSel ? null : p.id, true) },
      eye(p.visible ? 'on' : 'off', () => commit((d) => { const q = d.sections[si].categories[ci].points[pi]; q.visible = !q.visible; })),
      h('span', { class: 'dot', style: { background: color } }),
      h('span', { class: 'pt-name' }, p.name, p.text ? h('span', { class: 'tag', title: 'Hat eine Textkarte fürs Publikum' }, 'Text') : null, p.note ? h('span', { class: 'tag', title: p.note }, 'Notiz') : null),
      p.shapes.length ? h('button', { class: 'mini', title: 'Publikum hierhin zoomen (und einblenden)', onclick: (e) => { e.stopPropagation(); zoomToPoint(p, true); } }, '🔍') : null));
  if (isSel) row.append(renderDetail(cat, si, ci, p, pi));
  return row;
}

function renderDetail(cat, si, ci, p, pi) {
  const upd = (fn) => commit((d) => fn(d.sections[si].categories[ci].points[pi]));
  const from = h('input', { size: 3, placeholder: 'von' }), to = h('input', { size: 3, placeholder: 'bis' });
  const voice = h('select', {}, VOICES.map(([v, n]) => h('option', { value: v }, n)));
  const scoreSel = scoreSelect(store.get('lastScore', L.columns[0].id));
  voice.value = store.get('lastVoice', 'alle');
  const addMeasures = () => {
    const a = from.value.trim(), b = to.value.trim() || a;
    if (!a) return;
    const map = mapById(scoreSel.value);
    if (!map) return toast('Keine Taktkarte für diese Partitur');
    store.set('lastScore', scoreSel.value);
    const shapes = measureShapes(map, a, b, voice.value);
    if (!shapes) return toast(`Takt ${a}–${b} nicht gefunden`);
    store.set('lastVoice', voice.value);
    upd((q) => { q.shapes.push(...shapes); if (opts.autoShow) q.visible = true; });
  };
  from.onkeydown = to.onkeydown = (e) => { if (e.key === 'Enter') addMeasures(); };
  return h('div', { class: 'detail', onclick: (e) => e.stopPropagation() },
    h('label', {}, 'Name ', h('input', { value: p.name, onchange: (e) => upd((q) => { q.name = e.target.value; }) })),
    h('div', { class: 'row' },
      h('label', {}, h('input', { type: 'checkbox', checked: !!p.color, onchange: (e) => upd((q) => { q.color = e.target.checked ? (q.color || cat.color) : null; }) }), ' eigene Farbe '),
      p.color ? h('input', { type: 'color', class: 'swatch', value: p.color, onchange: (e) => upd((q) => { q.color = e.target.value; }) }) : null,
      h('select', { onchange: (e) => upd((q) => { q.style = e.target.value; }) },
        h('option', { value: 'fill', selected: p.style !== 'outline' }, 'Fläche'),
        h('option', { value: 'outline', selected: p.style === 'outline' }, 'nur Rahmen')),
      h('label', {}, h('input', { type: 'checkbox', checked: p.showLabel, onchange: (e) => upd((q) => { q.showLabel = e.target.checked; }) }), ' Beschriftung')),
    h('div', { class: 'row' }, h('span', {}, 'Takte'), scoreSel, from, '–', to, voice, h('button', { onclick: addMeasures }, '+ markieren')),
    h('div', { class: 'row' },
      h('span', { class: 'muted' }, `${p.shapes.length} Form(en)`),
      p.shapes.length ? h('button', { onclick: () => upd((q) => { q.shapes.pop(); }) }, 'Letzte entfernen') : null,
      p.shapes.length ? h('button', { onclick: () => { if (confirm('Alle Formen dieses Punkts löschen?')) upd((q) => { q.shapes = []; }); } }, 'Alle entfernen') : null),
    h('div', { class: 'hint' }, 'Im Editor zeichnen (▭ ◯ ● ✎) fügt Formen zu diesem Punkt hinzu.'),
    h('label', { class: 'block' }, 'Textkarte fürs Publikum (erscheint beim Einblenden)',
      h('textarea', { rows: 3, value: p.text || '', onchange: (e) => upd((q) => { q.text = e.target.value; }) })),
    h('label', { class: 'block' }, 'Notiz (nur für dich)',
      h('textarea', { rows: 2, value: p.note || '', onchange: (e) => upd((q) => { q.note = e.target.value; }) })),
    h('div', { class: 'row' },
      h('button', { onclick: () => commit((d) => move(d.sections[si].categories[ci].points, pi, -1)) }, '↑'),
      h('button', { onclick: () => commit((d) => move(d.sections[si].categories[ci].points, pi, 1)) }, '↓'),
      h('select', { title: 'In andere Kategorie verschieben', onchange: (e) => movePointTo(p.id, e.target.value) },
        h('option', { value: '' }, 'Verschieben nach…'),
        doc.sections.flatMap((s) => s.categories.map((c) => h('option', { value: c.id }, `${s.title} › ${c.name}`)))),
      h('span', { class: 'spacer' }),
      h('button', { class: 'danger', onclick: () => { if (confirm(`„${p.name}“ löschen?`)) { sel = { point: null, shape: null }; commit((d) => d.sections[si].categories[ci].points.splice(pi, 1)); } } }, 'Löschen')));
}

function menuBtn(items) {
  return h('button', {
    class: 'mini', title: 'Mehr', onclick: (e) => {
      e.stopPropagation();
      document.querySelectorAll('.popmenu').forEach((m) => m.remove());
      const b = e.currentTarget.getBoundingClientRect();
      const m = h('div', { class: 'popmenu', style: { top: b.bottom + 'px', left: Math.max(8, b.right - 180) + 'px' } },
        items.map(([label, fn]) => h('button', { onclick: () => { m.remove(); fn(); } }, label)));
      document.body.append(m);
      setTimeout(() => addEventListener('click', () => m.remove(), { once: true }));
    },
  }, '⋯');
}
function move(arr, i, d) { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; }
function renameCat(si, ci) { const t = prompt('Kategorie:', doc.sections[si].categories[ci].name); if (t) commit((d) => { d.sections[si].categories[ci].name = t; }); }
function addCategory(si) {
  const name = prompt('Name der Kategorie (eigene Farbe):', 'Neue Kategorie');
  if (!name) return;
  const colors = ['#e53935', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#00acc1', '#d81b60', '#6d4c41', '#c0ca33', '#3949ab'];
  collapsed.delete(doc.sections[si].id);
  commit((d) => d.sections[si].categories.push({ id: uid('c'), name, color: colors[Math.floor(Math.random() * colors.length)], note: '', points: [] }));
}
function newPointObj(name) {
  return { id: uid('p'), name, visible: false, color: null, style: 'fill', showLabel: true, text: '', note: '', shapes: [] };
}
function addPoint(si, ci) {
  const cat = doc.sections[si].categories[ci];
  const name = prompt('Name des Punkts:', `${cat.name} ${cat.points.length + 1}`);
  if (!name) return;
  const p = newPointObj(name);
  sel = { point: p.id, shape: null };
  commit((d) => d.sections[si].categories[ci].points.push(p));
}
function movePointTo(pid, catId) {
  if (!catId) return;
  commit((d) => {
    const it = findPoint(d, pid); const target = findCategory(d, catId);
    if (!it || !target) return;
    it.cat.points.splice(it.cat.points.indexOf(it.point), 1);
    target.cat.points.push(it.point);
  });
}
$('addSection').onclick = () => {
  const t = prompt('Name des Abschnitts:', 'Neuer Abschnitt');
  if (t) commit((d) => d.sections.push({ id: uid('sec'), title: t, categories: [{ id: uid('c'), name: t, color: '#1e88e5', note: '', points: [] }] }));
};

function pointBBox(p) { return unionRect(p.shapes.map((s) => shapeBBox(s, L))); }
function zoomToPoint(p, show) {
  const b = pointBBox(p);
  if (!b) return;
  if (show && !p.visible) commit((d) => { findPoint(d, p.id).point.visible = true; });
  setLive({ cam: padRect(b, 14, 120, 50) });
}
function selectPoint(id, reveal) {
  sel = { point: id, shape: null };
  renderAll();
  if (reveal && id) {
    const it = findPoint(doc, id);
    const b = it && pointBBox(it.point);
    if (b) {
      const v = editor.viewRect();
      const inside = b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + v.w && b.y + b.h <= v.y + v.h;
      if (!inside) editor.setCamera(padRect(b, 30, Math.min(v.w, columnAt(L, b.x + b.w / 2).w + 16), 0), true);
    }
  }
}

// Zielpunkt für neue Zeichnungen
function targetPoint(d) {
  if (sel.point) { const it = findPoint(d, sel.point); if (it) return it.point; }
  let sec = d.sections.find((s) => s.title === 'Vor Ort');
  if (!sec) { sec = { id: uid('sec'), title: 'Vor Ort', categories: [] }; d.sections.push(sec); }
  let cat = sec.categories[0];
  if (!cat) { cat = { id: uid('c'), name: 'Spontan', color: '#ff1744', note: '', points: [] }; sec.categories.push(cat); }
  const p = newPointObj('Markierung ' + (cat.points.length + 1));
  cat.points.push(p);
  sel = { point: p.id, shape: null };
  return p;
}
function addShape(shape) {
  commit((d) => {
    const p = targetPoint(d);
    p.shapes.push(shape);
    if (opts.autoShow) p.visible = true;
    sel = { point: p.id, shape: shape.id };
  });
}

// ---------- Editor-Overlay (Publikumsrahmen, Griffe, Entwürfe) ----------
var SVGNS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs) { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; }
var draft = null;
function drawUi() {
  const ui = editor.ui; ui.replaceChildren();
  const k = 1 / editor.t.s;
  const vis = Stage.visibleFor(live.cam || pageCam(1), aspect());
  ui.append(sv('rect', { x: vis.x, y: vis.y, width: vis.w, height: vis.h, class: 'liveframe', 'stroke-width': 2.5 * k, 'stroke-dasharray': `${8 * k} ${5 * k}` }));
  const lt = sv('text', { x: vis.x + 4 * k, y: vis.y - 5 * k, class: 'liveframe-label', 'font-size': 12 * k });
  lt.textContent = live.blackout ? 'Publikum (SCHWARZ)' : 'Publikum';
  ui.append(lt);
  const sh = selectedShape();
  if (sh && sh.type !== 'pen') {
    const b = shapeBBox(sh, L);
    for (const [cx, cy] of corners(b)) ui.append(sv('rect', { x: cx - 5 * k, y: cy - 5 * k, width: 10 * k, height: 10 * k, class: 'handle', 'stroke-width': 1.5 * k }));
  }
  if (draft) {
    if (draft.kind === 'box') {
      const r = normRect(draft.a, draft.b);
      const cls = draft.tool === 'frame' ? 'draft frame' : 'draft';
      ui.append(draft.tool === 'ellipse' || draft.tool === 'note'
        ? sv('ellipse', { cx: r.x + r.w / 2, cy: r.y + r.h / 2, rx: r.w / 2, ry: r.h / 2, class: cls, 'stroke-width': 2 * k })
        : sv('rect', { x: r.x, y: r.y, width: r.w, height: r.h, class: cls, 'stroke-width': 2 * k }));
    } else if (draft.kind === 'pen') {
      ui.append(sv('polyline', { points: draft.pts.map((p) => p.join(',')).join(' '), class: 'draft pen', 'stroke-width': draft.width }));
    }
  }
}
function corners(b) { return [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]; }
function normRect(a, b) { return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }; }
function selectedShape() {
  if (!sel.shape) return null;
  const it = sel.point && findPoint(doc, sel.point);
  return it ? it.point.shapes.find((s) => s.id === sel.shape) : null;
}

// ---------- Werkzeuge ----------
function setTool(t) {
  tool = t;
  document.querySelectorAll('#toolbar [data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  $('editor').dataset.tool = t;
}
document.querySelectorAll('#toolbar [data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
setTool('select');

function hitTest(w) {
  const k = 1 / editor.t.s;
  const items = [...iterPoints(doc)].filter(({ point }) => point.visible || opts.ghost);
  // ausgewählter Punkt zuerst, danach von oben nach unten
  items.sort((a, b) => (b.point.id === sel.point) - (a.point.id === sel.point));
  for (const { point } of items) {
    for (let i = point.shapes.length - 1; i >= 0; i--) {
      const s = point.shapes[i];
      const b = shapeBBox(s, L);
      if (s.type === 'pen') {
        const pg = L.pages[s.page - 1];
        const tol = Math.max((s.width || 2) / 2 + 3 * k, 5 * k);
        for (let j = 1; j < s.pts.length; j++) {
          if (segDist(w, { x: pg.x + s.pts[j - 1][0], y: pg.y + s.pts[j - 1][1] }, { x: pg.x + s.pts[j][0], y: pg.y + s.pts[j][1] }) < tol) return { point, shape: s };
        }
      } else if (w.x >= b.x - 3 * k && w.x <= b.x + b.w + 3 * k && w.y >= b.y - 3 * k && w.y <= b.y + b.h + 3 * k) return { point, shape: s };
    }
  }
  return null;
}
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const ed = $('editor');
let drag = null, spaceDown = false;
ed.addEventListener('pointerdown', (e) => {
  if (e.button === 2) return;
  ed.setPointerCapture(e.pointerId);
  const w = editor.toWorld(e.clientX, e.clientY);
  const start = { cx: e.clientX, cy: e.clientY, w, t: { ...editor.t } };
  if (e.button === 1 || spaceDown || tool === 'pan') { drag = { mode: 'pan', ...start }; return; }
  if (tool === 'select') {
    const k = 1 / editor.t.s;
    const sh = selectedShape();
    if (sh && sh.type !== 'pen') {
      const b = shapeBBox(sh, L);
      const ci = corners(b).findIndex(([x, y]) => Math.abs(w.x - x) < 8 * k && Math.abs(w.y - y) < 8 * k);
      if (ci >= 0) { drag = { mode: 'resize', corner: ci, orig: JSON.stringify(doc), ...start }; return; }
    }
    const hit = hitTest(w);
    if (hit) {
      sel = { point: hit.point.id, shape: hit.shape.id };
      renderAll();
      drag = { mode: 'move', orig: JSON.stringify(doc), pointId: hit.point.id, ...start };
      return;
    }
    drag = { mode: 'pan', clickEmpty: true, ...start };
    return;
  }
  if (tool === 'pen') { draft = { kind: 'pen', pts: [[w.x, w.y]], width: Number($('penWidth').value) || 2 }; drag = { mode: 'pen', ...start }; drawUi(); return; }
  draft = { kind: 'box', tool, a: w, b: w };
  drag = { mode: 'box', ...start };
  drawUi();
});
ed.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const w = editor.toWorld(e.clientX, e.clientY);
  const moved = Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) > (e.pointerType === 'mouse' ? 3 : 10);
  drag.moved = drag.moved || moved;
  if (drag.mode === 'pan') {
    editor.setTransform({ s: drag.t.s, tx: drag.t.tx + (e.clientX - drag.cx), ty: drag.t.ty + (e.clientY - drag.cy) }, true);
  } else if (drag.mode === 'move' || drag.mode === 'resize') {
    if (!drag.moved) return;
    const base = JSON.parse(drag.orig);
    const it = findPoint(base, sel.point);
    const s = it && it.point.shapes.find((x) => x.id === sel.shape);
    if (!s) return;
    const dx = w.x - drag.w.x, dy = w.y - drag.w.y;
    if (drag.mode === 'move') {
      if (s.type === 'pen') s.pts = s.pts.map(([x, y]) => [x + dx, y + dy]); else { s.x += dx; s.y += dy; }
    } else {
      let x0 = s.x, y0 = s.y, x1 = s.x + s.w, y1 = s.y + s.h;
      if (drag.corner % 2 === 0) x0 += dx; else x1 += dx;
      if (drag.corner < 2) y0 += dy; else y1 += dy;
      s.x = Math.min(x0, x1); s.y = Math.min(y0, y1); s.w = Math.max(2, Math.abs(x1 - x0)); s.h = Math.max(2, Math.abs(y1 - y0));
    }
    doc = base;
    editor.setDoc(doc); drawUi();
    drag.dirty = true;
  } else if (drag.mode === 'box') {
    draft.b = w; drawUi();
  } else if (drag.mode === 'pen') {
    const last = draft.pts[draft.pts.length - 1];
    if (Math.hypot(w.x - last[0], w.y - last[1]) > 0.8 / Math.max(editor.t.s / 3, 0.3)) { draft.pts.push([w.x, w.y]); drawUi(); }
  }
});
ed.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.mode === 'pan') {
    if (d.clickEmpty && !d.moved) {
      if (tapPage(d.w)) return;
      if (sel.shape || sel.point) { sel = { point: sel.point, shape: null }; renderAll(); }
    }
    return;
  }
  if (d.mode === 'move' && !d.moved) { tapMark(d.pointId); return; }
  if ((d.mode === 'move' || d.mode === 'resize') && d.dirty) {
    const after = doc; doc = JSON.parse(d.orig);
    commit((x) => { Object.assign(x, after); });
    return;
  }
  if (d.mode === 'pen') {
    const pts = draft.pts; draft = null;
    if (pts.length < 2) { drawUi(); return; }
    const pg = pageAt(L, pts[0][0], pts[0][1]);
    addShape({ id: uid('s'), type: 'pen', page: pg.n, width: Number($('penWidth').value) || 2, pts: pts.map(([x, y]) => [round(x - pg.x), round(y - pg.y)]) });
    return;
  }
  if (d.mode === 'box') {
    const r = normRect(draft.a, draft.b); const t = draft.tool; draft = null;
    if (t === 'breath' && !d.moved) {
      const size = Number($('breathSize').value) || 14;
      const pg = pageAt(L, d.w.x, d.w.y);
      const glyph = $('breathGlyph').value;
      const w = glyph === 'caesura' ? size * 0.9 : size * 0.6;
      addShape({ id: uid('s'), type: 'symbol', glyph, page: pg.n, x: round(d.w.x - pg.x - w / 2), y: round(d.w.y - pg.y - size / 2), w: round(w), h: size });
      return;
    }
    if (t === 'breath') { drawUi(); return; }
    if (t === 'note' && !d.moved) {
      const size = Number($('noteSize').value) || 11;
      const pg = pageAt(L, d.w.x, d.w.y);
      addShape({ id: uid('s'), type: 'ellipse', page: pg.n, x: round(d.w.x - pg.x - size / 2), y: round(d.w.y - pg.y - size / 2), w: size, h: size });
      return;
    }
    if (r.w < 2 || r.h < 2) { drawUi(); return; }
    if (t === 'frame') { setLive({ cam: r }); setTool('select'); return; }
    const pg = pageAt(L, r.x + r.w / 2, r.y + r.h / 2);
    addShape({ id: uid('s'), type: t === 'rect' ? 'rect' : 'ellipse', page: pg.n, x: round(r.x - pg.x), y: round(r.y - pg.y), w: round(r.w), h: round(r.h) });
  }
});
// Tippen auf eine Markierung: ausgeblendet -> einblenden. Doppeltippen: Publikum zoomt auf die Markierung.
let lastTap = { id: null, t: 0 };
function tapMark(pointId) {
  const now = performance.now();
  const dbl = lastTap.id === pointId && now - lastTap.t < 400;
  lastTap = dbl ? { id: null, t: 0 } : { id: pointId, t: now };
  const it = findPoint(doc, pointId);
  if (!it) return;
  if (dbl) { zoomToPoint(it.point, true); toast(`Publikum zoomt auf „${it.point.name}“`); return; }
  if (!it.point.visible) { commit((d) => { findPoint(d, pointId).point.visible = true; }); toast(`„${it.point.name}“ eingeblendet`); }
}
// Doppeltippen auf eine leere Stelle einer Seite: Publikum sieht die ganze Seite
let lastPageTap = { n: 0, t: 0 };
function tapPage(w) {
  const pg = pageAt(L, w.x, w.y);
  const inside = w.x >= pg.x && w.x <= pg.x + pg.w && w.y >= pg.y && w.y <= pg.y + pg.h;
  if (!inside) { lastPageTap = { n: 0, t: 0 }; return false; }
  const now = performance.now();
  if (lastPageTap.n === pg.n && now - lastPageTap.t < 400) {
    lastPageTap = { n: 0, t: 0 };
    setLive({ cam: pageCam(pg.n) });
    const col = L.columns[pg.col];
    toast(`Publikum: ${col.name}, Seite ${pg.n - col.first + 1}`);
    return true;
  }
  lastPageTap = { n: pg.n, t: now };
  return false;
}
const round = (v) => Math.round(v * 100) / 100;

ed.addEventListener('wheel', (e) => {
  e.preventDefault();
  const t = editor.t;
  if (e.ctrlKey || e.metaKey) {
    const f = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025));
    zoomAt(e.clientX, e.clientY, f);
  } else {
    editor.setTransform({ s: t.s, tx: t.tx - e.deltaX, ty: t.ty - e.deltaY }, true);
  }
}, { passive: false });
function zoomAt(cx, cy, f) {
  const t = editor.t; const b = ed.getBoundingClientRect();
  const s = Math.max(0.2, Math.min(40, t.s * f));
  const px = cx - b.left, py = cy - b.top;
  editor.setTransform({ s, tx: px - (px - t.tx) * (s / t.s), ty: py - (py - t.ty) * (s / t.s) }, true);
}
const centerZoom = (f) => { const b = ed.getBoundingClientRect(); zoomAt(b.left + b.width / 2, b.top + b.height / 2, f); };
$('zoomIn').onclick = () => centerZoom(1.3);
$('zoomOut').onclick = () => centerZoom(1 / 1.3);
$('zoomFit').onclick = () => {
  const v = editor.viewRect(), col = editorColumn();
  editor.setTransform(fitColumn(col, v.y + v.h / 2 - editor.vh / 2 / (editor.vw / (col.w + 16))));
};
function scoreSelect(value) {
  const sel = h('select', { title: 'Partitur' }, L.columns.map((c) => h('option', { value: c.id }, c.name.replace('partitur', '').replace('Partitur', '') || c.name)));
  sel.value = value;
  return sel;
}
// Sprung zwischen den Partituren
const jump = $('scoreJump');
for (const c of L.columns) jump.append(h('button', { title: `${c.name} im Editor anzeigen`, onclick: () => editor.setTransform(fitColumn(c, 0)) }, c.name.replace('partitur', '')));
const camScore = scoreSelect(L.columns[0].id);
camScore.id = 'camScore';
$('camFrom').before(camScore);
$('zoomLive').onclick = () => editor.setCamera(Stage.visibleFor(live.cam || pageCam(1), aspect()), true);

// ---------- Kopfzeile ----------
$('btnBlackout').onclick = () => setLive({ blackout: !live.blackout });
$('btnHideAll').onclick = () => commit((d) => { for (const { point } of iterPoints(d)) point.visible = false; });
$('btnUndo').onclick = undo;
$('btnRedo').onclick = redo;
$('btnOpenView').onclick = () => window.open('/', 'werkanalyse-publikum', 'popup,width=1280,height=720');
for (const [id, key] of [['optGhost', 'ghost'], ['optAutoShow', 'autoShow'], ['optFollow', 'follow']]) {
  $(id).checked = opts[key];
  $(id).onchange = (e) => {
    opts[key] = e.target.checked; store.set(key, opts[key]);
    if (key === 'ghost') { editor.opts.ghost = opts.ghost; editor.renderMarks(); }
    if (key === 'follow' && opts.follow) applyLive(true);
  };
}
$('importFile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data.sections)) throw new Error();
    if (!confirm('Aktuelles Projekt durch die Datei ersetzen?')) return;
    const r = await fetch('/api/project', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    if (!r.ok) throw new Error();
    past.push(JSON.stringify(doc)); doc = { ...data, rev: newRev() }; renderAll(); toast('Importiert');
  } catch { toast('Datei konnte nicht importiert werden'); }
  e.target.value = '';
};
$('btnDelView').onclick = () => {
  const views = doc.views || [];
  if (!views.length) return toast('Keine gemerkten Ausschnitte');
  const name = prompt('Welchen gemerkten Ausschnitt löschen? Name eingeben:\n' + views.map((v) => '• ' + v.name).join('\n'));
  if (!name) return;
  const i = views.findIndex((v) => v.name === name.trim());
  if (i < 0) return toast('Nicht gefunden');
  commit((d) => d.views.splice(i, 1));
};
$('btnReset').onclick = async () => {
  if (!confirm('Alle Änderungen verwerfen und die ursprüngliche Vorbereitung laden?\n(Tipp: vorher exportieren)')) return;
  past.push(JSON.stringify(doc));
  const r = await fetch('/api/reset', { method: 'POST' });
  if (r.ok) { doc = await (await fetch('/api/project')).json(); renderAll(); toast('Zurückgesetzt – mit ↶ rückgängig machbar'); }
};

// ---------- Tastatur ----------
addEventListener('keydown', (e) => {
  const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inField) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !inField) { e.preventDefault(); redo(); return; }
  if (inField || e.ctrlKey || e.metaKey || e.altKey) return;
  const map = { v: 'select', r: 'rect', e: 'ellipse', n: 'note', t: 'breath', p: 'pen', a: 'frame', h: 'pan' };
  const k = e.key.toLowerCase();
  if (map[k]) { setTool(map[k]); return; }
  if (k === 'b') { setLive({ blackout: !live.blackout }); return; }
  if (k === 'l') { $('zoomLive').click(); return; }
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); stepSystem(1); return; }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); stepSystem(-1); return; }
  if (e.key === ' ') { spaceDown = true; ed.classList.add('panning'); e.preventDefault(); return; }
  if (e.key === 'Escape') { draft = null; drag = null; sel = { point: null, shape: null }; setTool('select'); renderAll(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && sel.shape) {
    const sid = sel.shape;
    sel = { point: sel.point, shape: null };
    commit((d) => { const it = findPoint(d, sel.point); if (it) it.point.shapes = it.point.shapes.filter((s) => s.id !== sid); });
  }
});
addEventListener('keyup', (e) => { if (e.key === ' ') { spaceDown = false; ed.classList.remove('panning'); } });
ed.addEventListener('contextmenu', (e) => e.preventDefault());

// Titel per Klick umbenennen
$('docTitle').title = 'Klicken zum Umbenennen';
$('docTitle').style.cursor = 'pointer';
$('docTitle').onclick = () => {
  const t = prompt('Titel des Werks:', doc.title || '');
  if (t) commit((d) => { d.title = t; });
};
