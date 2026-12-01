export const net = {
  ws: null, connected: false, you: null, code: null, room: null,
  ping: 0, onMessage: null, onClose: null
};

let pingTimer = null;

export function connect() {
  return new Promise((resolve) => {
    if (net.connected) { resolve(true); return; }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws;
    try { ws = new WebSocket(`${proto}://${location.host}/ws`); }
    catch { resolve(false); return; }
    const timeout = setTimeout(() => { try { ws.close(); } catch { /* noop */ } resolve(false); }, 4000);
    ws.onopen = () => {
      clearTimeout(timeout);
      net.ws = ws; net.connected = true;
      pingTimer = setInterval(() => send({ t: 'ping', ts: Date.now() }), 2000);
      send({ t: 'ping', ts: Date.now() });
      resolve(true);
    };
    ws.onerror = () => { clearTimeout(timeout); resolve(false); };
    ws.onclose = () => {
      net.connected = false; net.ws = null;
      clearInterval(pingTimer);
      net.onClose && net.onClose();
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pong') { net.ping = Date.now() - m.ts; return; }
      net.onMessage && net.onMessage(m);
    };
  });
}

export function send(m) {
  if (net.ws && net.ws.readyState === 1) net.ws.send(JSON.stringify(m));
}

export function disconnect() {
  if (net.ws) { net.onClose = null; try { net.ws.close(); } catch { /* noop */ } net.ws = null; }
  net.connected = false;
  clearInterval(pingTimer);
}