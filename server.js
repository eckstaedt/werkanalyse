'use strict';
// Werkanalyse – kleiner Server: statische Dateien, Login, WebSocket-Synchronisation, Speicherung.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const SEED_DIR = path.join(__dirname, 'seed');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PDFJS_DIR = path.join(__dirname, 'node_modules', 'pdfjs-dist', 'build');
const PRESENTER_PASSWORD = process.env.PRESENTER_PASSWORD || '';
const VIEW_PASSWORD = process.env.VIEW_PASSWORD || '';

if (!PRESENTER_PASSWORD) {
  console.warn('WARNUNG: PRESENTER_PASSWORD ist nicht gesetzt – der Redner-Bereich ist ungeschützt.');
}

fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });
const projectFile = path.join(DATA_DIR, 'project.json');
if (!fs.existsSync(projectFile)) fs.copyFileSync(path.join(SEED_DIR, 'project.json'), projectFile);

const secretFile = path.join(DATA_DIR, 'secret');
if (!process.env.SESSION_SECRET && !fs.existsSync(secretFile)) {
  fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
}
const SECRET = process.env.SESSION_SECRET || fs.readFileSync(secretFile, 'utf8').trim();

function dataOrSeed(name) {
  const p = path.join(DATA_DIR, name);
  return fs.existsSync(p) ? p : path.join(SEED_DIR, name);
}

// Partituren (Reihenfolge = Spalten nebeneinander). Eigene Liste in DATA_DIR/scores.json möglich.
const SCORES = JSON.parse(fs.readFileSync(dataOrSeed('scores.json'), 'utf8'));

// ---------- Zustand ----------
let doc = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
let live = { rev: 0, cam: null, blackout: false };
const liveFile = path.join(DATA_DIR, 'live.json');
try { live = { ...live, ...JSON.parse(fs.readFileSync(liveFile, 'utf8')) }; } catch { /* noch nicht vorhanden */ }

let saveTimer = null;
let lastBackup = 0;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
function writeAtomic(file, content) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}
function saveNow() {
  try {
    writeAtomic(projectFile, JSON.stringify(doc));
    writeAtomic(liveFile, JSON.stringify(live));
    const now = Date.now();
    if (now - lastBackup > 5 * 60 * 1000) {
      lastBackup = now;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      fs.writeFileSync(path.join(DATA_DIR, 'backups', `project-${stamp}.json`), JSON.stringify(doc));
      const files = fs.readdirSync(path.join(DATA_DIR, 'backups')).sort();
      for (const f of files.slice(0, Math.max(0, files.length - 100))) fs.unlinkSync(path.join(DATA_DIR, 'backups', f));
    }
  } catch (e) {
    console.error('Speichern fehlgeschlagen:', e);
  }
}

// ---------- Auth ----------
function sign(role) {
  return role + '.' + crypto.createHmac('sha256', SECRET).update('role:' + role).digest('hex');
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function roles(req) {
  const tok = parseCookies(req).wa_session || '';
  const presenter = !PRESENTER_PASSWORD || safeEqual(tok, sign('presenter'));
  const viewer = presenter || !VIEW_PASSWORD || safeEqual(tok, sign('viewer'));
  return { presenter, viewer };
}

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
function sendFile(res, file, cache = 'no-cache') {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Nicht gefunden');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache });
    const stream = fs.createReadStream(file);
    stream.on('error', (e) => { console.error('Lesefehler', file, e.message); res.destroy(); });
    stream.pipe(res);
  });
}
function send(res, code, body, type = 'text/plain; charset=utf-8', headers = {}) {
  res.writeHead(code, { 'Content-Type': type, ...headers });
  res.end(body);
}
function json(res, code, obj, headers) { send(res, code, JSON.stringify(obj), MIME['.json'], headers); }
function readBody(req, limit = 5e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('zu groß')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function cookieHeader(value, maxAge) {
  const secure = process.env.COOKIE_SECURE === 'false' ? '' : '; Secure';
  return `wa_session=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

process.on('uncaughtException', (e) => console.error('Unerwarteter Fehler:', e));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const r = roles(req);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (p === '/' || p === '/view') return sendFile(res, path.join(PUBLIC_DIR, 'view.html'));
    if (p === '/presenter' || p === '/redner') return sendFile(res, path.join(PUBLIC_DIR, 'presenter.html'));
    if (p === '/healthz') return send(res, 200, 'ok');

    if (p === '/api/me') return json(res, 200, { ...r, presenterPasswordSet: !!PRESENTER_PASSWORD, viewPasswordSet: !!VIEW_PASSWORD });
    if (p === '/api/login' && req.method === 'POST') {
      const { password = '', role = 'presenter' } = JSON.parse(await readBody(req, 1e4) || '{}');
      if (role === 'presenter' && PRESENTER_PASSWORD && safeEqual(password, PRESENTER_PASSWORD)) {
        return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(sign('presenter'), 60 * 60 * 24 * 30) });
      }
      if (role === 'viewer' && VIEW_PASSWORD && (safeEqual(password, VIEW_PASSWORD) || (PRESENTER_PASSWORD && safeEqual(password, PRESENTER_PASSWORD)))) {
        const asPresenter = PRESENTER_PASSWORD && safeEqual(password, PRESENTER_PASSWORD);
        return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(sign(asPresenter ? 'presenter' : 'viewer'), 60 * 60 * 24 * 30) });
      }
      await new Promise((ok) => setTimeout(ok, 600));
      return json(res, 401, { ok: false, error: 'Falsches Passwort' });
    }
    if (p === '/api/logout' && req.method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) });

    if (p === '/api/scores') return r.viewer ? json(res, 200, SCORES.map(({ id, name }) => ({ id, name }))) : send(res, 401, 'Bitte anmelden');
    let m;
    if ((m = p.match(/^\/scores\/([a-z0-9_-]+)\.pdf$/))) {
      const sc = SCORES.find((x) => x.id === m[1]);
      if (!sc) return send(res, 404, 'Nicht gefunden');
      return r.viewer ? sendFile(res, dataOrSeed(sc.file)) : send(res, 401, 'Bitte anmelden');
    }
    if ((m = p.match(/^\/api\/scoremap\/([a-z0-9_-]+)$/))) {
      const sc = SCORES.find((x) => x.id === m[1]);
      if (!sc || !sc.map) return send(res, 404, 'Nicht gefunden');
      return r.viewer ? sendFile(res, dataOrSeed(sc.map)) : send(res, 401, 'Bitte anmelden');
    }
    if (p === '/api/project' && req.method === 'GET') {
      if (!r.viewer) return send(res, 401, 'Bitte anmelden');
      const dl = url.searchParams.has('download');
      return json(res, 200, doc, dl ? { 'Content-Disposition': 'attachment; filename="werkanalyse-projekt.json"' } : {});
    }
    if (p === '/api/project' && req.method === 'PUT') {
      if (!r.presenter) return send(res, 401, 'Bitte anmelden');
      const incoming = JSON.parse(await readBody(req));
      if (!incoming || !Array.isArray(incoming.sections)) return json(res, 400, { error: 'Ungültige Datei' });
      doc = { ...incoming, rev: Date.now() * 1000 };
      scheduleSave();
      broadcast({ type: 'doc', doc });
      return json(res, 200, { ok: true });
    }
    if (p === '/api/reset' && req.method === 'POST') {
      if (!r.presenter) return send(res, 401, 'Bitte anmelden');
      doc = { ...JSON.parse(fs.readFileSync(path.join(SEED_DIR, 'project.json'), 'utf8')), rev: Date.now() * 1000 };
      scheduleSave();
      broadcast({ type: 'doc', doc });
      return json(res, 200, { ok: true });
    }

    if (p.startsWith('/vendor/pdfjs/')) {
      const name = path.basename(p);
      if (!['pdf.min.mjs', 'pdf.worker.min.mjs'].includes(name)) return send(res, 404, 'Nicht gefunden');
      return sendFile(res, path.join(PDFJS_DIR, name), 'public, max-age=86400');
    }
    // statische Dateien aus public/
    const file = path.normalize(path.join(PUBLIC_DIR, p));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, 'Nicht gefunden');
    return sendFile(res, file);
  } catch (e) {
    console.error(e);
    return send(res, 500, 'Fehler');
  }
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 10e6 });
const clients = new Set();

function audienceInfo() {
  const views = [...clients].filter((c) => c.kind === 'view' && c.size);
  const last = views[views.length - 1];
  return { type: 'audience', count: views.length, size: last ? last.size : null };
}
function broadcast(msg, except) {
  const s = JSON.stringify(msg);
  for (const c of clients) if (c !== except && c.ws.readyState === 1) c.ws.send(s);
}
function toPresenters(msg) {
  const s = JSON.stringify(msg);
  for (const c of clients) if (c.presenter && c.ws.readyState === 1) c.ws.send(s);
}

wss.on('connection', (ws, req) => {
  const r = roles(req);
  if (!r.viewer) { ws.close(4001, 'unauthorized'); return; }
  const client = { ws, presenter: r.presenter, kind: 'unknown', size: null };
  clients.add(client);
  ws.send(JSON.stringify({ type: 'init', doc, live, canEdit: r.presenter }));
  ws.send(JSON.stringify(audienceInfo()));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'hello') {
      client.kind = msg.kind === 'view' ? 'view' : 'presenter';
      if (msg.size) client.size = { w: Number(msg.size.w) || 0, h: Number(msg.size.h) || 0 };
      toPresenters(audienceInfo());
      return;
    }
    if (msg.type === 'size') {
      client.size = { w: Number(msg.size.w) || 0, h: Number(msg.size.h) || 0 };
      toPresenters(audienceInfo());
      return;
    }
    if (!client.presenter) return;
    if (msg.type === 'doc' && msg.doc && Array.isArray(msg.doc.sections)) {
      doc = msg.doc;
      scheduleSave();
      broadcast({ type: 'doc', doc }, client);
    } else if (msg.type === 'live' && msg.live) {
      live = msg.live;
      scheduleSave();
      broadcast({ type: 'live', live }, client);
    }
  });
  ws.on('close', () => { clients.delete(client); toPresenters(audienceInfo()); });
});

// Verbindungen lebendig halten (Proxys schließen sonst inaktive Sockets)
setInterval(() => {
  for (const c of clients) if (c.ws.readyState === 1) c.ws.ping();
}, 25000);

function shutdown() { clearTimeout(saveTimer); saveNow(); process.exit(0); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(PORT, () => console.log(`Werkanalyse läuft auf http://localhost:${PORT}  (Daten: ${DATA_DIR})`));
