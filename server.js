import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8080;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(__dirname, urlPath);
  if (!filePath.startsWith(__dirname)) { res.writeHead(403); res.end(); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---------- weapon table (server-side damage validation) ----------
const WEAPONS = {
  arx: { dmg: 33, hs: 4, rpm: 585 },
  phm: { dmg: 28, hs: 4, rpm: 660 },
  op9: { dmg: 150, hs: 1.7, rpm: 40 },
  shf: { dmg: 55, hs: 3, rpm: 160 },
  spc: { dmg: 22, hs: 3.5, rpm: 800 }
};
const TARGET_KILLS = 25;
const MATCH_TIME = 300;
const MAX_PLAYERS = 6;

const rooms = new Map();
let nextId = 1;
let nextPackId = 1;

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do { code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join(''); }
  while (rooms.has(code));
  return code;
}

function lobbyState(room) {
  return {
    t: 'lobby', code: room.code, host: room.host, map: room.map,
    players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, ready: p.ready }))
  };
}

function broadcast(room, msg, exceptId) {
  const data = JSON.stringify(msg);
  for (const p of room.players.values()) {
    if (p.id !== exceptId && p.ws.readyState === 1) p.ws.send(data);
  }
}

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }

function publicPlayer(p) {
  return { id: p.id, name: p.name, kills: p.kills, deaths: p.deaths, hs: p.hs, shots: p.shots, hits: p.hits };
}

function startMatch(room) {
  room.phase = 'match';
  room.timeLeft = MATCH_TIME;
  for (const p of room.players.values()) {
    p.kills = 0; p.deaths = 0; p.hs = 0; p.shots = 0; p.hits = 0;
    p.hp = 100; p.alive = true; p.lastShot = 0; p.prot = Date.now() + 2500;
  }
  room.packs = new Map();
  broadcast(room, {
    t: 'start', map: room.map, target: TARGET_KILLS, duration: MATCH_TIME,
    players: [...room.players.values()].map(publicPlayer)
  });
  clearInterval(room.timer);
  room.timer = setInterval(() => {
    room.timeLeft--;
    if (room.timeLeft <= 0) endMatch(room);
  }, 1000);
}

function endMatch(room) {
  if (room.phase !== 'match') return;
  room.phase = 'lobby';
  clearInterval(room.timer);
  const scores = [...room.players.values()].map(publicPlayer).sort((a, b) => b.kills - a.kills);
  broadcast(room, { t: 'end', scores, winner: scores[0]?.id ?? null });
  broadcast(room, lobbyState(room));
}

function checkWin(room) {
  for (const p of room.players.values()) {
    if (p.kills >= TARGET_KILLS) { endMatch(room); return; }
  }
}

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const me = { id: nextId++, ws, name: '玩家', room: null, ready: false, kills: 0, deaths: 0, hs: 0, shots: 0, hits: 0, hp: 100, alive: true, lastShot: 0, lastState: 0, prot: 0 };
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const room = me.room;

    switch (m.t) {
      case 'ping': send(ws, { t: 'pong', ts: m.ts }); break;

      case 'create': {
        if (room) break;
        me.name = String(m.name || '玩家').slice(0, 12);
        const code = makeCode();
        const r = { code, host: me.id, map: m.map || 'neon', phase: 'lobby', players: new Map([[me.id, me]]), timer: null, timeLeft: MATCH_TIME, packs: new Map() };
        rooms.set(code, r);
        me.room = r;
        send(ws, { t: 'created', code, you: me.id, room: lobbyState(r) });
        break;
      }

      case 'join': {
        if (room) break;
        const r = rooms.get(String(m.code || '').toUpperCase().trim());
        if (!r) { send(ws, { t: 'error', msg: '房间不存在' }); break; }
        if (r.players.size >= MAX_PLAYERS) { send(ws, { t: 'error', msg: '房间已满（6人）' }); break; }
        if (r.phase !== 'lobby') { send(ws, { t: 'error', msg: '对局进行中，无法加入' }); break; }
        me.name = String(m.name || '玩家').slice(0, 12);
        me.room = r;
        r.players.set(me.id, me);
        send(ws, { t: 'joined', code: r.code, you: me.id, room: lobbyState(r) });
        broadcast(r, { t: 'lobby', ...lobbyState(r) }, me.id);
        broadcast(r, { t: 'chat', from: '系统', msg: `${me.name} 加入了房间` });
        break;
      }

      case 'leave': {
        if (!room) break;
        removePlayer(room, me);
        me.room = null;
        send(ws, { t: 'left' });
        break;
      }

      case 'ready': {
        if (!room) break;
        me.ready = !!m.ready;
        broadcast(room, lobbyState(room));
        break;
      }

      case 'setmap': {
        if (!room || room.host !== me.id || room.phase !== 'lobby') break;
        room.map = m.map;
        broadcast(room, lobbyState(room));
        break;
      }

      case 'start': {
        if (!room || room.host !== me.id || room.phase !== 'lobby') break;
        if (room.players.size < 1) break;
        startMatch(room);
        break;
      }

      case 'state': {
        if (!room || room.phase !== 'match') break;
        me.p = m.p; me.yaw = m.yaw; me.pitch = m.pitch; me.w = m.w; me.st = m.st;
        break;
      }

      case 'shot': {
        if (!room || room.phase !== 'match' || !me.alive) break;
        const w = WEAPONS[m.w];
        if (!w) break;
        const now = Date.now();
        if (now - me.lastShot < (60000 / w.rpm) * 0.7) break;
        me.lastShot = now;
        me.shots++;
        broadcast(room, { t: 'shot', id: me.id, o: m.o, d: m.d, w: m.w }, me.id);
        break;
      }

      case 'hit': {
        if (!room || room.phase !== 'match' || !me.alive) break;
        const target = room.players.get(m.target);
        if (!target || !target.alive || target.id === me.id) break;
        if (target.prot && Date.now() < target.prot) break;
        const w = WEAPONS[m.w];
        if (!w) break;
        const head = !!m.head;
        const dmg = Math.round(w.dmg * (head ? w.hs : 1));
        target.hp -= dmg;
        me.hits++;
        if (head) me.hs++;
        if (target.hp <= 0) {
          target.alive = false;
          target.deaths++;
          me.kills++;
          broadcast(room, { t: 'kill', killer: me.id, victim: target.id, head, killerName: me.name, victimName: target.name, scores: [...room.players.values()].map(publicPlayer) });
          const pid = nextPackId++;
          const pp = target.p || [0, 0, 0];
          room.packs.set(pid, { id: pid, p: [pp[0], pp[2]], expire: Date.now() + 20000 });
          broadcast(room, { t: 'pack', id: pid, p: [pp[0], pp[2]] });
          checkWin(room);
        } else {
          broadcast(room, { t: 'damage', target: target.id, from: me.id, dmg, head, hp: target.hp });
        }
        break;
      }

      case 'respawn': {
        if (!room || room.phase !== 'match' || me.alive) break;
        me.alive = true; me.hp = 100; me.prot = Date.now() + 2500;
        me.p = m.p;
        broadcast(room, { t: 'respawn', id: me.id, p: m.p }, me.id);
        break;
      }

      case 'pickup': {
        if (!room || room.phase !== 'match' || !me.alive) break;
        const pack = room.packs && room.packs.get(m.id);
        if (!pack) break;
        const pp = me.p || [0, 0, 0];
        if (Math.hypot(pp[0] - pack.p[0], pp[2] - pack.p[1]) > 2.2) break;
        room.packs.delete(m.id);
        me.hp = Math.min(100, me.hp + 40);
        broadcast(room, { t: 'packgone', id: m.id });
        broadcast(room, { t: 'heal', target: me.id, hp: me.hp, amount: 40 });
        break;
      }

      case 'chat': {
        if (!room) break;
        broadcast(room, { t: 'chat', from: me.name, msg: String(m.msg || '').slice(0, 80) });
        break;
      }
    }
  });

  ws.on('close', () => {
    if (me.room) removePlayer(me.room, me);
  });
});

function removePlayer(room, p) {
  room.players.delete(p.id);
  broadcast(room, { t: 'chat', from: '系统', msg: `${p.name} 离开了房间` });
  if (room.players.size === 0) {
    clearInterval(room.timer);
    rooms.delete(room.code);
    return;
  }
  if (room.host === p.id) room.host = room.players.keys().next().value;
  if (room.phase === 'match') broadcast(room, { t: 'player_left', id: p.id, scores: [...room.players.values()].map(publicPlayer) });
  broadcast(room, lobbyState(room));
}

// state relay 15 Hz
setInterval(() => {
  const nowMs = Date.now();
  for (const room of rooms.values()) {
    if (room.phase !== 'match') continue;
    const states = [];
    for (const p of room.players.values()) {
      if (p.p) states.push({ id: p.id, p: p.p, yaw: p.yaw, pitch: p.pitch, hp: p.hp, w: p.w, st: p.st, alive: p.alive, iv: p.prot > nowMs ? 1 : 0 });
    }
    broadcast(room, { t: 'states', players: states, time: room.timeLeft });
    if (room.packs) for (const [id, pack] of room.packs) {
      if (nowMs > pack.expire) { room.packs.delete(id); broadcast(room, { t: 'packgone', id }); }
    }
  }
}, 66);

// heartbeat
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`\n  AIMFORGE 枪火训练场`);
  console.log(`  ➜ 本机:   http://localhost:${PORT}`);
  console.log(`  ➜ 联机:   局域网玩家访问 http://<你的IP>:${PORT}，创建/加入房间即可对战\n`);
});