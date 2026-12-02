// Publikums-Ansicht: zeigt nur, was der Redner freigibt.
import { loadScore } from './score.js';
import { Stage } from './stage.js';
import { connect, ensureLogin } from './sync.js';

await ensureLogin('viewer');
const score = await loadScore();
const el = document.getElementById('stage');
let live = { cam: null };
let sync;
const stage = new Stage(el, score, { hires: true, onResize: () => sync && sync.sendSize({ w: innerWidth, h: innerHeight }) });
stage.setCamera(null, false);

sync = connect({
  kind: 'view',
  onInit: (m) => { stage.setDoc(m.doc); applyLive(m.live, false); },
  onDoc: (doc) => stage.setDoc(doc),
  onLive: (l) => applyLive(l, true),
  onStatus: (ok) => document.body.classList.toggle('offline', !ok),
  onAuthError: () => location.reload(),
});

function applyLive(l, animate) {
  const camChanged = JSON.stringify(l.cam) !== JSON.stringify(live.cam);
  live = l;
  if (camChanged || !animate) stage.setCamera(l.cam, animate);
  stage.setBlackout(l.blackout);
}

function toggleFs() {
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {});
}
el.addEventListener('dblclick', toggleFs);
el.addEventListener('click', () => { if (!document.fullscreenElement) toggleFs(); });
addEventListener('keydown', (e) => { if (e.key === 'f' || e.key === 'F') toggleFs(); });
// Mauszeiger nach kurzer Zeit ausblenden
let idle;
addEventListener('mousemove', () => {
  document.body.classList.remove('idle');
  clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 2000);
});
setTimeout(() => document.body.classList.add('idle'), 3000);
