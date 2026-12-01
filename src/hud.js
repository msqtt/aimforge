import * as THREE from 'three/webgpu';
import { world } from './world.js';
import { player, spreadPx, currentWeapon } from './player.js';
import { WEAPONS } from './weapons.js';
import { settings } from './settings.js';
import { hasLOS } from './physics.js';
import { trainAccuracy } from './training.js';

const _mmEye = new THREE.Vector3();
const _mmV = new THREE.Vector3();
const _mmProj = new THREE.Matrix4();
const _mmFrustum = new THREE.Frustum();

const $ = (id) => document.getElementById(id);
const el = {};
['hud', 'hp-num', 'hp-fill', 'healthpanel', 'stance-tag', 'ammo-mag', 'ammo-res', 'weapon-name', 'weapon-mode',
 'ammopanel', 'reload-hint', 'match-time', 'score-you', 'score-foe', 'foe-label', 'crosshair', 'hitmarker',
 'killbanner', 'announce', 'killfeed', 'dmg-vignette', 'hit-dir', 'dmg-numbers', 'respawn', 'rsp-killer',
 'rsp-num', 'rsp-fill', 'rsp-primary', 'rsp-secondary', 'scoreboard', 'sb-body', 'sb-mode', 'minimap', 'chatlog', 'fps', 'ping',
 'backend-badge', 'room-tag', 'room-code-hud', 'toast', 'match-target', 'scope',
 'invuln-tag', 'invuln-num', 'invuln-glow',
 'matchbar', 'trainbar', 'tb-score', 'tb-time', 'tb-acc', 'train-drill-name', 'track-meter', 'tm-fill'].forEach(id => el[id] = $(id));

const _proj = new THREE.Vector3();

// 仅在值变化时写 DOM，避免每帧触发样式失效
function setText(node, v) {
  v = String(v);
  if (node.__t !== v) { node.__t = v; node.textContent = v; }
}
function setWidth(node, v) {
  if (node.__w !== v) { node.__w = v; node.style.width = v; }
}

export function showHUD(v) { el.hud.classList.toggle('hidden', !v); }

export function setTrainMode(v) {
  el.matchbar.classList.toggle('hidden', v);
  el.trainbar.classList.toggle('hidden', !v);
  el['train-drill-name'].classList.toggle('hidden', !v);
  if (!v) el['track-meter'].classList.add('hidden');
}

export function updateTrainHUD(train) {
  if (!train) return;
  setText(el['tb-score'], train.score);
  const t = Math.max(0, Math.ceil(train.timeLeft));
  setText(el['tb-time'], t);
  el['tb-time'].classList.toggle('low', t <= 10);
  setText(el['tb-acc'], Math.round(trainAccuracy(train) * 100) + '%');
  setText(el['train-drill-name'], `${train.def.name} · ${train.def.en}`);
  const isTrack = train.drill === 'track';
  el['track-meter'].classList.toggle('hidden', !isTrack);
  if (isTrack) {
    const frac = train.duration ? Math.min(1, train.onTargetT / train.duration) : 0;
    setWidth(el['tm-fill'], (frac * 100).toFixed(1) + '%');
    el['track-meter'].classList.toggle('on', train.onTarget);
  }
}

export function setBackend(isWebGPU, reason) {
  el['backend-badge'].textContent = isWebGPU ? 'WebGPU' : 'WebGL2';
  el['backend-badge'].classList.toggle('webgl', !isWebGPU);
  el['backend-badge'].title = isWebGPU ? 'WebGPU 渲染后端（点击无操作）' : (reason || 'WebGL2 回退渲染，点击查看原因');
  el['backend-badge'].style.cursor = isWebGPU ? 'default' : 'help';
}

export function updateHUD(match) {
  const ws = currentWeapon();
  const w = WEAPONS[ws.id];
  setText(el['hp-num'], Math.max(0, Math.ceil(player.hp)));
  setWidth(el['hp-fill'], Math.max(0, player.hp) + '%');
  el.healthpanel.classList.toggle('low', player.hp <= 35);
  el['dmg-vignette'].classList.toggle('low-hp', player.alive && player.hp <= 25);
  const iv = player.alive && player.invulnT > 0;
  el['invuln-tag'].classList.toggle('hidden', !iv);
  el['invuln-glow'].classList.toggle('on', iv);
  if (iv) setText(el['invuln-num'], (Math.ceil(player.invulnT * 10) / 10).toFixed(1));

  if (w.melee) {
    setText(el['ammo-mag'], '∞');
    el['ammo-mag'].classList.remove('empty');
    setText(el['ammo-res'], '近战');
    el.ammopanel.classList.remove('reloading');
    el['reload-hint'].classList.add('hidden');
  } else if (match && match.mode === 'train') {
    setText(el['ammo-mag'], '∞');
    el['ammo-mag'].classList.remove('empty');
    setText(el['ammo-res'], '∞');
    el.ammopanel.classList.remove('reloading');
    el['reload-hint'].classList.add('hidden');
  } else {
    setText(el['ammo-mag'], ws.reloadT >= 0 ? '··' : ws.ammo);
    el['ammo-mag'].classList.toggle('empty', ws.ammo === 0 && ws.reloadT < 0);
    setText(el['ammo-res'], '∞');
    el.ammopanel.classList.toggle('reloading', ws.reloadT >= 0);
    el['reload-hint'].classList.toggle('hidden', !(ws.ammo === 0 && ws.reloadT < 0));
  }
  setText(el['weapon-name'], w.name);
  setText(el['weapon-mode'], w.caliber);

  const stance = !player.grounded ? '空中' : player.crouchT > 0.5 ? '蹲下' : (player.speedRatio < 0.05 ? '站立' : '移动');
  setText(el['stance-tag'], stance);

  const gap = Math.max(2, Math.min(60, settings.chGap + spreadPx())).toFixed(1) + 'px';
  if (el.crosshair.__gap !== gap) { el.crosshair.__gap = gap; el.crosshair.style.setProperty('--gap', gap); }
  el.crosshair.classList.toggle('ads', player.adsT > 0.55 && !!w.scope);
  el.crosshair.classList.toggle('dead', !player.alive);
  el.scope.classList.toggle('hidden', !(player.adsT > 0.55 && !!w.scope && player.alive));

  if (match) {
    const t = Math.max(0, Math.ceil(match.time));
    setText(el['match-time'], `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
    el['match-time'].classList.toggle('low', t <= 30);
    setText(el['score-you'], player.kills);
    setText(el['score-foe'], match.foeScore());
    setText(el['match-target'], `目标 ${match.target} 杀`);
  }
}

export function hitmarker(head) {
  el.hitmarker.classList.remove('show', 'head');
  void el.hitmarker.offsetWidth;
  el.hitmarker.classList.add('show');
  el.hitmarker.classList.toggle('head', head);
}

export function killBanner(text, head, sub) {
  const d = document.createElement('div');
  d.className = 'kb-item' + (head ? ' head' : '');
  d.innerHTML = text + (sub ? `<small>${sub}</small>` : '');
  el.killbanner.appendChild(d);
  setTimeout(() => d.remove(), 1500);
}

export function announce(text, sub) {
  const d = document.createElement('div');
  d.className = 'an-item';
  d.innerHTML = text + (sub ? `<small>${sub}</small>` : '');
  el.announce.appendChild(d);
  setTimeout(() => d.remove(), 2300);
}

const GUN_SVG = '<svg class="kf-ico" viewBox="0 0 24 14"><path d="M1 5h14l2-2h4v3l-3 2h-6l-1 4h-3l1-4H4l-1 3H1z" fill="currentColor"/></svg>';

export function killFeed(killer, victim, head, youKill, youVictim) {
  const d = document.createElement('div');
  d.className = 'kf-row' + (youKill ? ' you you-kill' : '') + (youVictim ? ' victim-you' : '');
  d.innerHTML = `<span class="kf-k">${esc(killer)}</span>${GUN_SVG}${head ? '<span class="kf-hs">爆头</span>' : ''}<span class="kf-v">${esc(victim)}</span>`;
  el.killfeed.prepend(d);
  while (el.killfeed.children.length > 5) el.killfeed.lastChild.remove();
  setTimeout(() => { d.classList.add('fade'); setTimeout(() => d.remove(), 550); }, 5000);
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function damageFlash(fromPos) {
  el['dmg-vignette'].classList.remove('hit');
  void el['dmg-vignette'].offsetWidth;
  el['dmg-vignette'].classList.add('hit');
  setTimeout(() => el['dmg-vignette'].classList.remove('hit'), 120);
  if (fromPos) {
    const dx = fromPos.x - player.pos.x, dz = fromPos.z - player.pos.z;
    const rel = Math.atan2(-dx, -dz) - player.yaw;
    const arc = document.createElement('div');
    arc.className = 'hd-arc';
    arc.style.transform = `rotate(${rel}rad)`;
    el['hit-dir'].appendChild(arc);
    setTimeout(() => arc.remove(), 850);
  }
}

export function healFeedback(amount) {
  el.healthpanel.classList.remove('healed');
  void el.healthpanel.offsetWidth;
  el.healthpanel.classList.add('healed');
  setTimeout(() => el.healthpanel.classList.remove('healed'), 650);
  const d = document.createElement('div');
  d.className = 'heal-n';
  d.textContent = '+' + amount;
  el['dmg-numbers'].appendChild(d);
  setTimeout(() => d.remove(), 950);
}

export function damageNumber(worldPos, dmg, head) {
  _proj.copy(worldPos).project(world.camera);
  if (_proj.z > 1) return;
  const x = (_proj.x * 0.5 + 0.5) * innerWidth;
  const y = (-_proj.y * 0.5 + 0.5) * innerHeight;
  const d = document.createElement('div');
  d.className = 'dmg-n' + (head ? ' head' : '') + (dmg === 0 ? ' zero' : '');
  d.textContent = dmg;
  d.style.left = (x + (Math.random() - 0.5) * 30) + 'px';
  d.style.top = (y - 20) + 'px';
  el['dmg-numbers'].appendChild(d);
  setTimeout(() => d.remove(), 720);
}

export function showRespawn(killerName) {
  el.respawn.classList.remove('hidden');
  el['rsp-killer'].textContent = killerName ? `被 ${killerName} 击杀` : '阵亡';
  refreshRespawnLoadout();
}
export function refreshRespawnLoadout() {
  setText(el['rsp-primary'], WEAPONS[settings.weapon].name);
  setText(el['rsp-secondary'], WEAPONS[settings.secondary].name);
}
export function updateRespawn(frac, secs) {
  setText(el['rsp-num'], Math.ceil(secs));
  setWidth(el['rsp-fill'], (frac * 100) + '%');
}
export function hideRespawn() { el.respawn.classList.add('hidden'); }

export function showScoreboard(v, rows, modeLabel) {
  el.scoreboard.classList.toggle('hidden', !v);
  if (!v) return;
  el['sb-mode'].textContent = modeLabel;
  el['sb-body'].innerHTML = rows.map((r, i) =>
    `<tr class="${r.you ? 'you' : ''} ${r.dead ? 'dead' : ''}"><td>${i + 1}</td><td>${esc(r.name)}${r.bot ? ' <small style="color:var(--muted)">BOT</small>' : ''}</td><td>${r.kills}</td><td>${r.deaths}</td><td>${r.hs}</td><td>${r.acc}</td><td>${r.ping}</td></tr>`
  ).join('');
}

export function chat(from, msg, sys = false) {
  const d = document.createElement('div');
  if (sys) d.className = 'sys';
  d.innerHTML = sys ? esc(msg) : `<b>${esc(from)}</b> ${esc(msg)}`;
  el.chatlog.appendChild(d);
  while (el.chatlog.children.length > 5) el.chatlog.firstChild.remove();
  setTimeout(() => d.remove(), 9000);
}

export function setRoomTag(code) {
  el['room-tag'].classList.toggle('hidden', !code);
  if (code) el['room-code-hud'].textContent = code;
}

export function toast(msg, err = false) {
  const d = document.createElement('div');
  d.className = 'toast-item' + (err ? ' err' : '');
  d.textContent = msg;
  el.toast.appendChild(d);
  setTimeout(() => { d.style.opacity = '0'; d.style.transition = 'opacity .4s'; setTimeout(() => d.remove(), 450); }, 2600);
}

export function setPerf(fps, ping, tier = 0) {
  setText(el.fps, fps + ' FPS' + (tier > 0 ? ' · 自适应' : ''));
  if (ping != null) {
    el.ping.classList.remove('hidden');
    setText(el.ping, ping + 'ms');
  } else el.ping.classList.add('hidden');
}

// ============ 小地图 ============
const mmCtx = el.minimap.getContext('2d');
export function drawMinimap(mapData, entities) {
  const S = 172, half = mapData.half;
  const k = (S - 12) / (half * 2);
  const tx = (x) => S / 2 + x * k;
  const tz = (z) => S / 2 + z * k;
  mmCtx.clearRect(0, 0, S, S);
  mmCtx.fillStyle = 'rgba(18,13,32,0.55)';
  mmCtx.fillRect(0, 0, S, S);
  for (const w of mapData.walls) {
    const bright = Math.min(1, w.h / 4);
    mmCtx.fillStyle = `rgba(178,140,255,${0.2 + bright * 0.42})`;
    mmCtx.fillRect(tx(w.x - w.w / 2), tz(w.z - w.d / 2), w.w * k, w.d * k);
  }
  // 仅显示当前视角内可见的敌人（在视锥内且无墙体遮挡），避免小地图透视
  const cam = world.camera;
  cam.updateMatrixWorld();
  _mmEye.set(player.pos.x, player.pos.y + player.eye, player.pos.z);
  _mmProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  _mmFrustum.setFromProjectionMatrix(_mmProj);
  const colliders = mapData.colliders;
  for (const e of entities) {
    if (!e.alive || e === player) continue;
    _mmV.set(e.pos.x, e.pos.y + 1.3, e.pos.z);
    if (!_mmFrustum.containsPoint(_mmV)) continue;
    if (colliders && !hasLOS(_mmEye, _mmV, colliders)) continue;
    mmCtx.fillStyle = e.isBot ? '#f5a524' : '#8b5cf6';
    mmCtx.beginPath();
    mmCtx.arc(tx(e.pos.x), tz(e.pos.z), 3, 0, Math.PI * 2);
    mmCtx.fill();
  }
  // 玩家箭头
  mmCtx.save();
  mmCtx.translate(tx(player.pos.x), tz(player.pos.z));
  mmCtx.rotate(-player.yaw);
  mmCtx.fillStyle = '#c084fc';
  mmCtx.beginPath();
  mmCtx.moveTo(0, -6);
  mmCtx.lineTo(4.4, 5);
  mmCtx.lineTo(0, 2.6);
  mmCtx.lineTo(-4.4, 5);
  mmCtx.closePath();
  mmCtx.fill();
  mmCtx.restore();
}