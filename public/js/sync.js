// Verbindung zum Server (WebSocket) + BroadcastChannel für Fenster im selben Browser.
// Der BroadcastChannel hält Redner- und Publikumsfenster auf demselben Laptop
// auch dann synchron, wenn das Internet kurz weg ist.
export function connect({ kind, onInit, onDoc, onLive, onAudience, onStatus, onAuthError }) {
  let ws = null, retry = 0, closed = false;
  let docRev = -1, liveRev = -1;
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('werkanalyse') : null;

  const applyDoc = (doc) => { if ((doc.rev || 0) <= docRev && docRev > 0) return; docRev = doc.rev || 0; onDoc && onDoc(doc); };
  const applyLive = (live) => { if ((live.rev || 0) <= liveRev && liveRev > 0) return; liveRev = live.rev || 0; onLive && onLive(live); };

  if (bc) bc.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'doc') applyDoc(m.doc);
    if (m.type === 'live') applyLive(m.live);
  };

  function open() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}/ws`);
    ws.onopen = () => {
      retry = 0;
      ws.send(JSON.stringify({ type: 'hello', kind, size: { w: innerWidth, h: innerHeight } }));
      onStatus && onStatus(true);
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'init') {
        // Init immer übernehmen (Server ist die Quelle), Revisionen merken
        docRev = m.doc.rev || 0; liveRev = m.live.rev || 0;
        onInit && onInit(m);
      } else if (m.type === 'doc') applyDoc(m.doc);
      else if (m.type === 'live') applyLive(m.live);
      else if (m.type === 'audience') onAudience && onAudience(m);
    };
    ws.onclose = (e) => {
      onStatus && onStatus(false);
      if (e.code === 4001) { onAuthError && onAuthError(); return; }
      if (closed) return;
      retry = Math.min(retry + 1, 6);
      setTimeout(open, 400 * retry);
    };
    ws.onerror = () => { try { ws.close(); } catch { /* egal */ } };
  }
  open();

  return {
    get online() { return ws && ws.readyState === 1; },
    sendDoc(doc) {
      docRev = doc.rev;
      if (bc) bc.postMessage({ type: 'doc', doc });
      if (ws && ws.readyState === 1) { ws.send(JSON.stringify({ type: 'doc', doc })); return true; }
      return false;
    },
    sendLive(live) {
      liveRev = live.rev;
      if (bc) bc.postMessage({ type: 'live', live });
      if (ws && ws.readyState === 1) { ws.send(JSON.stringify({ type: 'live', live })); return true; }
      return false;
    },
    sendSize(size) { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'size', size })); },
    close() { closed = true; ws && ws.close(); },
  };
}

export async function ensureLogin(role) {
  const me = await (await fetch('/api/me')).json();
  if (role === 'presenter' ? me.presenter : me.viewer) return true;
  return new Promise((resolve) => {
    const box = document.createElement('form');
    box.className = 'login';
    box.innerHTML = `<div class="login-box"><h1>Werkanalyse</h1><p>${role === 'presenter' ? 'Redner-Ansicht' : 'Publikums-Ansicht'} – bitte Passwort eingeben</p>
      <input type="password" autocomplete="current-password" placeholder="Passwort" autofocus>
      <button type="submit">Anmelden</button><div class="err"></div></div>`;
    document.body.appendChild(box);
    const input = box.querySelector('input');
    input.focus();
    box.onsubmit = async (e) => {
      e.preventDefault();
      const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: input.value, role }) });
      if (r.ok) { box.remove(); resolve(true); } else { box.querySelector('.err').textContent = 'Falsches Passwort'; input.select(); }
    };
  });
}
