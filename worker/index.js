// AIMFORGE Cloudflare Worker: static assets + Gateway Durable Object (online rooms).
// The Gateway is a singleton DO holding all rooms, ported from the local Node server.

const WEAPONS = {
  arx: { dmg: 33, hs: 4, rpm: 585 },
  phm: { dmg: 28, hs: 4, rpm: 660 },
  op9: { dmg: 150, hs: 1.7, rpm: 40 },
  shf: { dmg: 55, hs: 3, rpm: 160 },
  spc: { dmg: 22, hs: 3.5, rpm: 800 },
  ghs: { dmg: 30, hs: 3.5, rpm: 240 }
};
const TARGET_KILLS = 25;
const MATCH_TIME = 300;
const MAX_PLAYERS = 6;
const OPEN = 1;

export class Gateway {
  constructor(state, env) {
    this.rooms = new Map();
    this.sockets = new Set();
    this.nextId = 1;
    this.nextPackId = 1;
    // 15Hz state relay + pack expiry
    setInterval(() => this.relay(), 66);
    // heartbeat
    setInterval(() => {
      for (const ws of this.sockets) {
        if (!ws.isAlive) { try { ws.close(1000, 'heartbeat timeout'); } catch { /* noop */ } this.sockets.delete(ws); continue; }
        ws.isAlive = false;
        try { ws.send(JSON.stringify({ t: 'ping', ts: Date.now() })); } catch { /* noop */ }
      }
    }, 15000);
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    server.isAlive = true;
    this.sockets.add(server);
    const me = { id: this.nextId++, ws: server, name: '玩家', room: null, ready: false, kills: 0, deaths: 0, hs: 0, shots: 0, hits: 0, hp: 100, alive: true, lastShot: 0, prot: 0 };
    server.me = me;
    server.addEventListener('message', (e) => {
      server.isAlive = true;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'ping') { server.isAlive = true; this.send(server, { t: 'pong', ts: m.ts }); return; }
      this.onMessage(me, m);
    });
    server.addEventListener('close', () => {
      this.sockets.delete(server);
      if (me.room) this.removePlayer(me.room, me);
    });
    server.addEventListener('error', () => {
      this.sockets.delete(server);
      if (me.room) this.removePlayer(me.room, me);
    });
    return new Response(null, { status: 101, webSocket: client });
  }

  makeCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do { code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join(''); }
    while (this.rooms.has(code));
    return code;
  }

  lobbyState(room) {
    return { t: 'lobby', code: room.code, host: room.host, map: room.map, players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, ready: p.ready })) };
  }
  broadcast(room, msg, exceptId) {
    const data = JSON.stringify(msg);
    for (const p of room.players.values()) if (p.id !== exceptId && p.ws.readyState === OPEN) { try { p.ws.send(data); } catch { /* noop */ } }
  }
  send(ws, msg) { if (ws.readyState === OPEN) { try { ws.send(JSON.stringify(msg)); } catch { /* noop */ } } }
  publicPlayer(p) { return { id: p.id, name: p.name, kills: p.kills, deaths: p.deaths, hs: p.hs, shots: p.shots, hits: p.hits }; }

  startMatch(room) {
    room.phase = 'match';
    room.timeLeft = MATCH_TIME;
    for (const p of room.players.values()) { p.kills = 0; p.deaths = 0; p.hs = 0; p.shots = 0; p.hits = 0; p.hp = 100; p.alive = true; p.lastShot = 0; p.prot = Date.now() + 2500; }
    room.packs = new Map();
    this.broadcast(room, { t: 'start', map: room.map, target: TARGET_KILLS, duration: MATCH_TIME, players: [...room.players.values()].map(p => this.publicPlayer(p)) });
    clearInterval(room.timer);
    room.timer = setInterval(() => { room.timeLeft--; if (room.timeLeft <= 0) this.endMatch(room); }, 1000);
  }
  endMatch(room) {
    if (room.phase !== 'match') return;
    room.phase = 'lobby';
    clearInterval(room.timer);
    const scores = [...room.players.values()].map(p => this.publicPlayer(p)).sort((a, b) => b.kills - a.kills);
    this.broadcast(room, { t: 'end', scores, winner: scores[0]?.id ?? null });
    this.broadcast(room, this.lobbyState(room));
  }
  checkWin(room) { for (const p of room.players.values()) if (p.kills >= TARGET_KILLS) { this.endMatch(room); return; } }

  onMessage(me, m) {
    const room = me.room;
    const ws = me.ws;
    switch (m.t) {
      case 'create': {
        if (room) break;
        me.name = String(m.name || '玩家').slice(0, 12);
        const code = this.makeCode();
        const r = { code, host: me.id, map: m.map || 'neon', phase: 'lobby', players: new Map([[me.id, me]]), timer: null, timeLeft: MATCH_TIME, packs: new Map() };
        this.rooms.set(code, r);
        me.room = r;
        this.send(ws, { t: 'created', code, you: me.id, room: this.lobbyState(r) });
        break;
      }
      case 'join': {
        if (room) break;
        const r = this.rooms.get(String(m.code || '').toUpperCase().trim());
        if (!r) { this.send(ws, { t: 'error', msg: '房间不存在' }); break; }
        if (r.players.size >= MAX_PLAYERS) { this.send(ws, { t: 'error', msg: '房间已满（6人）' }); break; }
        if (r.phase !== 'lobby') { this.send(ws, { t: 'error', msg: '对局进行中，无法加入' }); break; }
        me.name = String(m.name || '玩家').slice(0, 12);
        me.room = r;
        r.players.set(me.id, me);
        this.send(ws, { t: 'joined', code: r.code, you: me.id, room: this.lobbyState(r) });
        this.broadcast(r, { t: 'lobby', ...this.lobbyState(r) }, me.id);
        this.broadcast(r, { t: 'chat', from: '系统', msg: `${me.name} 加入了房间` });
        break;
      }
      case 'leave': { if (!room) break; this.removePlayer(room, me); me.room = null; this.send(ws, { t: 'left' }); break; }
      case 'ready': { if (!room) break; me.ready = !!m.ready; this.broadcast(room, this.lobbyState(room)); break; }
      case 'setmap': { if (!room || room.host !== me.id || room.phase !== 'lobby') break; room.map = m.map; this.broadcast(room, this.lobbyState(room)); break; }
      case 'start': { if (!room || room.host !== me.id || room.phase !== 'lobby') break; if (room.players.size < 1) break; this.startMatch(room); break; }
      case 'state': { if (!room || room.phase !== 'match') break; me.p = m.p; me.yaw = m.yaw; me.pitch = m.pitch; me.w = m.w; me.st = m.st; break; }
      case 'shot': {
        if (!room || room.phase !== 'match' || !me.alive) break;
        const w = WEAPONS[m.w]; if (!w) break;
        const now = Date.now();
        if (now - me.lastShot < (60000 / w.rpm) * 0.7) break;
        me.lastShot = now; me.shots++;
        this.broadcast(room, { t: 'shot', id: me.id, o: m.o, d: m.d, w: m.w }, me.id);
        break;
      }
      case 'hit': {
        if (!room || room.phase !== 'match' || !me.alive) break;
        const target = room.players.get(m.target);
        if (!target || !target.alive || target.id === me.id) break;
        if (target.prot && Date.now() < target.prot) break;
        const w = WEAPONS[m.w]; if (!w) break;
        const head = !!m.head;
        const dmg = Math.round(w.dmg * (head ? w.hs : 1));
        target.hp -= dmg; me.hits++; if (head) me.hs++;
        if (target.hp <= 0) {
          target.alive = false; target.deaths++; me.kills++;
          this.broadcast(room, { t: 'kill', killer: me.id, victim: target.id, head, killerName: me.name, victimName: target.name, scores: [...room.players.values()].map(p => this.publicPlayer(p)) });
          const pid = this.nextPackId++;
          const pp = target.p || [0, 0, 0];
          room.packs.set(pid, { id: pid, p: [pp[0], pp[2]], expire: Date.now() + 20000 });
          this.broadcast(room, { t: 'pack', id: pid, p: [pp[0], pp[2]] });
          this.checkWin(room);
        } else {
          this.broadcast(room, { t: 'damage', target: target.id, from: me.id, dmg, head, hp: target.hp });
        }
        break;
      }
      case 'respawn': {
        if (!room || room.phase !== 'match' || me.alive) break;
        me.alive = true; me.hp = 100; me.prot = Date.now() + 2500; me.p = m.p;
        this.broadcast(room, { t: 'respawn', id: me.id, p: m.p }, me.id);
        break;
      }
      case 'pickup': {
        if (!room || room.phase !== 'match' || !me.alive) break;
        const pack = room.packs && room.packs.get(m.id); if (!pack) break;
        const pp = me.p || [0, 0, 0];
        if (Math.hypot(pp[0] - pack.p[0], pp[2] - pack.p[1]) > 2.2) break;
        room.packs.delete(m.id);
        me.hp = Math.min(100, me.hp + 40);
        this.broadcast(room, { t: 'packgone', id: m.id });
        this.broadcast(room, { t: 'heal', target: me.id, hp: me.hp, amount: 40 });
        break;
      }
      case 'chat': { if (!room) break; this.broadcast(room, { t: 'chat', from: me.name, msg: String(m.msg || '').slice(0, 80) }); break; }
    }
  }

  removePlayer(room, p) {
    room.players.delete(p.id);
    this.broadcast(room, { t: 'chat', from: '系统', msg: `${p.name} 离开了房间` });
    if (room.players.size === 0) { clearInterval(room.timer); this.rooms.delete(room.code); return; }
    if (room.host === p.id) room.host = room.players.keys().next().value;
    if (room.phase === 'match') this.broadcast(room, { t: 'player_left', id: p.id, scores: [...room.players.values()].map(x => this.publicPlayer(x)) });
    this.broadcast(room, this.lobbyState(room));
  }

  relay() {
    const nowMs = Date.now();
    for (const room of this.rooms.values()) {
      if (room.phase !== 'match') continue;
      const states = [];
      for (const p of room.players.values()) if (p.p) states.push({ id: p.id, p: p.p, yaw: p.yaw, pitch: p.pitch, hp: p.hp, w: p.w, st: p.st, alive: p.alive, iv: p.prot > nowMs ? 1 : 0 });
      this.broadcast(room, { t: 'states', players: states, time: room.timeLeft });
      if (room.packs) for (const [id, pack] of room.packs) if (nowMs > pack.expire) { room.packs.delete(id); this.broadcast(room, { t: 'packgone', id }); }
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const id = env.GATEWAY.idFromName('gateway');
      return env.GATEWAY.get(id).fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};