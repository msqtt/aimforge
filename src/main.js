import * as THREE from 'three/webgpu';
import { world, initWorld, setMap, renderFrame, setQuality, applyPerfTier } from './world.js';
import { buildMap, MAP_META } from './maps.js';
import { settings, loadSettings, saveSettings, loadStats, recordMatch, loadTrainHistory, recordTrain, bestTrainScore } from './settings.js';
import { initInput, requestLock, exitLock, isLocked, keys, mouse } from './input.js';
import { player, resetPlayer, updatePlayer, updateView, damagePlayer, currentWeapon, switchSlot, applyLoadout, INVULN_TIME } from './player.js';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS, setInfiniteAmmo } from './weapons.js';
import { createBot, updateBot, damageBot, removeBot, respawnBot } from './bots.js';
import { createHumanoid, setTagHP, hitTest, setEnemyHighlight, setEnemyTags, proximityFade, updateTag } from './entities.js';
import { raycastWorld } from './physics.js';
import { initEffects, updateEffects, clearEffects, spawnTracer, spawnSparks, spawnImpactFlash, deathBurst, initDust, setDustColor, tracerInfo } from './effects.js';
import { spawnPack, removePack, clearPacks, updatePacks, pickPack, packCount, PACK_HEAL } from './packs.js';
import { DRILL_BY_ID, initTraining, updateTraining, resolveTrainShot, cleanupTraining, trainResult } from './training.js';
import * as hud from './hud.js';
import * as menus from './menus.js';
import * as audio from './audio.js';
import { net, connect, send } from './net.js';

const DEG = Math.PI / 180;
const $ = (id) => document.getElementById(id);
const RESPAWN_TIME = 3;
const MATCH_TIME = 300;
const TARGET = 25;

const app = { state: 'boot', paused: false, match: null, orbitYaw: 0.6, respawnT: 0, bestStreak: 0, hsKills: 0, loadoutOpen: false, restarting: false };

const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _hit = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _euler = new THREE.Euler();
const _listener = { x: 0, y: 0, z: 0, yaw: 0 };

// ============ 启动 ============
async function boot() {
  loadSettings();
  loadStats();
  loadTrainHistory();
  // 兼容旧存档：武器 ids 必须在当前可选列表内（蜂群已不再作为副武器）
  if (!PRIMARY_IDS.includes(settings.weapon)) settings.weapon = 'arx';
  if (!SECONDARY_IDS.includes(settings.secondary)) settings.secondary = 'shf';
  if (!DRILL_BY_ID[settings.drill]) settings.drill = 'grid3';
  setEnemyHighlight(settings.enemyColor, settings.enemyGlow);
  setEnemyTags(settings.enemyTags);
  if (('ontouchstart' in window) && !matchMedia('(pointer: fine)').matches) {
    $('touch-notice').classList.remove('hidden');
  }
  try {
    await initWorld($('gl'), settings.quality);
  } catch (err) {
    $('boot-error').classList.remove('hidden');
    $('boot-error-msg').textContent = String(err && err.message || err);
    return;
  }
  hud.setBackend(world.isWebGPU, world.backendReason);
  $('backend-badge').addEventListener('click', () => {
    if (!world.isWebGPU && world.backendReason) hud.toast(world.backendReason, true);
  });
  initEffects();
  initDust();
  initInput(onLockChange);
  menus.initMenus(api);
  audio.setVolume(settings.vol);
  world.scene.add(world.camera);
  loadPreviewMap(settings.map);
  app.state = 'menu';
  menus.showMenu('mainmenu');
  net.onMessage = onNetMessage;
  net.onClose = onNetClose;
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKeyUp);
  $('clickplay').addEventListener('click', () => { audio.unlockAudio(); menus.enterFullscreen(); requestLock(); });
  // 指针锁定被拒（如 ESC 退出后的冷却期）：显示点击重试层，而不是卡死的暂停窗
  document.addEventListener('pointerlockerror', () => {
    if (app.state === 'match' && app.match && !app.match.over && !isLocked() && !app.loadoutOpen) {
      app.paused = true;
      app.restarting = false;
      menus.setModal('pause', false);
      $('clickplay').classList.remove('hidden');
    }
  });
  requestAnimationFrame(loop);
}

function loadPreviewMap(id) {
  const data = buildMap(id);
  setMap(data);
  setDustColor(data.accent2);
  if (app.match) app.match.mapData = data;
}

// ============ 对局生命周期 ============
function pickSpawn(avoid, lastSpawn) {
  const spawns = app.match.mapData.spawns;
  let best = null, bestScore = -Infinity;
  for (const s of spawns) {
    if (lastSpawn && s[0] === lastSpawn[0] && s[1] === lastSpawn[1]) continue;
    let minD = Infinity;
    for (const e of avoid) {
      if (!e.alive) continue;
      minD = Math.min(minD, Math.hypot(e.pos.x - s[0], e.pos.z - s[1]));
    }
    if (minD === Infinity) minD = 30;
    // 距离主导，随机仅作微小扰动，确保复活点尽量远离他人
    const score = minD * 3 + Math.random() * 1.2;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return best || spawns[Math.floor(Math.random() * spawns.length)];
}

function yawToCenter(x, z) { return Math.atan2(x, z); }

function cleanupMatch() {
  if (!app.match) return;
  for (const b of app.match.bots) removeBot(b);
  for (const r of app.match.remotes.values()) { r.model.release(); world.scene.remove(r.model.group); }
  cleanupTraining(app.match);
  clearEffects();
  clearPacks();
  app.match = null;
}

function beginMatch(mode, mapId) {
  cleanupMatch();
  setInfiniteAmmo(mode === 'train');
  const mapData = buildMap(mapId);
  setMap(mapData);
  setDustColor(mapData.accent2);
  const match = {
    mode, mapId, mapData, target: TARGET, time: MATCH_TIME, over: false,
    bots: [], remotes: new Map(), entities: [], lastStateSend: 0, scores: null,
    foeScore() {
      let m = 0;
      for (const e of this.entities) if (e !== player) m = Math.max(m, e.kills);
      return m;
    }
  };
  app.match = match;
  app.bestStreak = 0; app.hsKills = 0;
  player.kills = player.deaths = player.headshots = player.shots = player.hits = player.streak = 0;
  const spawn = mapData.spawns[Math.floor(Math.random() * mapData.spawns.length)];
  resetPlayer(spawn, settings.weapon, settings.secondary, yawToCenter(spawn[0], spawn[1]));
  player.lastSpawn = spawn;
  match.entities.push(player);
  app.respawnT = 0;
  app.paused = false;
  app.state = 'match';
  menus.showMenu(null);
  menus.setModal('pause', false);
  hud.showHUD(true);
  hud.hideRespawn();
  hud.setRoomTag(mode === 'online' ? net.code : null);
  $('foe-label').textContent = mode === 'online' ? '对手' : 'BOT';
  hud.setTrainMode(mode === 'train');
  audio.unlockAudio();
  audio.startAmbient(mapId);
  menus.enterFullscreen();
  if (mode === 'train') {
    const d = DRILL_BY_ID[settings.drill];
    hud.announce(d.name, `${d.en} · ${settings.trainDur}s · ${MAP_META[mapId].name}`);
  } else {
    hud.announce('死斗开始', `先取 ${TARGET} 杀 · ${MAP_META[mapId].name}`);
  }
  return match;
}

function startSolo() {
  const match = beginMatch('solo', settings.map);
  for (let i = 0; i < settings.botCount; i++) {
    // 每个 bot 落在离玩家及已生成 bot 最远的复活点，避免开局同边蹲守
    const s = pickSpawn(match.entities, null);
    const bot = createBot(i, settings.difficulty, s);
    bot.lastSpawn = s;
    match.bots.push(bot);
    match.entities.push(bot);
  }
  requestLock();
}

function startTrain() {
  const drill = DRILL_BY_ID[settings.drill] ? settings.drill : 'grid3';
  const match = beginMatch('train', 'range');
  const train = initTraining(match, drill, settings.trainDur);
  resetPlayer([train.origin.x, train.origin.z], settings.weapon, settings.secondary, train.yaw);
  player.invulnT = 0;
  player.lastSpawn = [train.origin.x, train.origin.z];
  hud.updateTrainHUD(train);
  requestLock();
}

function startOnline(m) {
  const match = beginMatch('online', m.map);
  match.time = m.duration;
  match.target = m.target;
  for (const p of m.players) {
    if (p.id === net.you) continue;
    addRemote(p.id, p.name);
  }
  if (isLocked()) return;
  $('clickplay').classList.remove('hidden');
}

function addRemote(id, name) {
  const model = createHumanoid(name, '#e8c15a', '#2de2e6');
  world.scene.add(model.group);
  const r = {
    id, name, isBot: false, color: '#e8c15a',
    pos: new THREE.Vector3(0, -10, 0), targetPos: new THREE.Vector3(),
    vel: new THREE.Vector3(), yaw: 0, targetYaw: 0, pitch: 0,
    hp: 100, alive: true, crouch: false, model, invuln: 0, stepDist: 0,
    kills: 0, deaths: 0, headshots: 0, shots: 0, hits: 0, speedRatio: 0, deathT: 0
  };
  app.match.remotes.set(id, r);
  app.match.entities.push(r);
  model.group.position.copy(r.pos);
  return r;
}

function closeAllModals() {
  menus.setModal('pause', false);
  menus.setModal('settings', false);
  menus.setModal('help', false);
  menus.setModal('loadout', false);
  app.loadoutOpen = false;
}

function quitMatch() {
  exitLock();
  menus.exitFullscreen();
  cleanupMatch();
  app.state = 'menu';
  app.paused = false;
  closeAllModals();
  hud.showHUD(false);
  hud.hideRespawn();
  hud.showScoreboard(false);
  hud.setRoomTag(null);
  $('clickplay').classList.add('hidden');
  audio.stopAmbient();
  if (net.room) { send({ t: 'leave' }); net.room = null; net.code = null; }
  loadPreviewMap(settings.map);
  menus.showMenu('mainmenu');
  menus.updateStatsStrip();
}

function endMatch(winner, onlineScores) {
  if (!app.match || app.match.over) return;
  app.match.over = true;
  exitLock();
  menus.exitFullscreen();
  app.state = 'end';
  app.paused = false;
  closeAllModals();
  hud.showHUD(false);
  hud.hideRespawn();
  hud.showScoreboard(false);
  $('clickplay').classList.add('hidden');
  audio.stopAmbient();

  if (app.match.mode === 'train') {
    const result = trainResult(app.match);
    const isBest = recordTrain(result);
    menus.renderEnd({
      train: { ...result, best: isBest },
      sub: `${MAP_META[app.match.mapId].name} · 练枪 · ${result.name}`,
      online: false, isHost: false
    });
    audio.playUI('confirm');
    return;
  }

  const acc = player.shots ? player.hits / player.shots : 0;
  const hsRate = player.hits ? player.headshots / player.hits : 0;
  const score = player.kills * 10 + player.headshots * 3 + acc * 50 - player.deaths * 2;
  const rank = score >= 250 ? 'S' : score >= 170 ? 'A' : score >= 100 ? 'B' : score >= 50 ? 'C' : 'D';
  let table, win;
  if (app.match.mode === 'online' && onlineScores) {
    table = onlineScores.map(s => ({
      name: s.name, kills: s.kills, deaths: s.deaths, hs: s.hs,
      acc: s.shots ? Math.round(s.hits / s.shots * 100) + '%' : '0%', you: s.id === net.you
    }));
    win = onlineScores[0] && onlineScores[0].id === net.you;
  } else {
    table = [...app.match.entities].sort((a, b) => b.kills - a.kills).map(e => ({
      name: e.name || settings.name, kills: e.kills, deaths: e.deaths, hs: e.headshots,
      acc: e.shots ? Math.round(e.hits / e.shots * 100) + '%' : '0%', you: e === player
    }));
    win = winner === player;
  }
  recordMatch({ kills: player.kills, shots: player.shots, hits: player.hits, headshots: player.headshots });
  menus.renderEnd({
    rank, win, kills: player.kills, deaths: player.deaths, shots: player.shots, hits: player.hits,
    headshots: player.headshots, hsKills: app.hsKills, bestStreak: app.bestStreak, table,
    sub: `${MAP_META[app.match.mapId].name} · ${app.match.mode === 'online' ? '联机死斗' : '单人死斗'}`,
    online: app.match.mode === 'online', isHost: net.room && net.room.host === net.you
  });
  audio.playUI('confirm');
}

// ============ 战斗解算 ============
function listenerUpdate() {
  _listener.x = world.camera.position.x;
  _listener.y = world.camera.position.y;
  _listener.z = world.camera.position.z;
  _listener.yaw = player.yaw;
}

function resolvePlayerShot(ev) {
  const match = app.match;
  world.camera.updateMatrixWorld();
  // 弹道从逻辑眼位解算（不受渲染插值影响），保证仿真与画面一致
  _origin.set(player.pos.x, player.pos.y + player.eye, player.pos.z);
  // 用开火瞬间（后座抬枪前）的指向解算弹道，保证首发落在准星所指处
  _euler.set(ev.aimP, ev.aimY, 0, 'YXZ');
  _dir.set(0, 0, -1).applyEuler(_euler);
  const sr = ev.spread * DEG;
  const a = Math.random() * Math.PI * 2;
  const r = Math.sqrt(Math.random()) * sr;
  _right.crossVectors(_dir, _up).normalize();
  _tmp.crossVectors(_right, _dir);
  _dir.addScaledVector(_right, Math.cos(a) * r).addScaledVector(_tmp, Math.sin(a) * r).normalize();

  if (match.mode === 'train') {
    match.train.shots = player.shots;
    const wt = raycastWorld(_origin, _dir, match.mapData.colliders, 160) ?? 160;
    const tr = resolveTrainShot(_origin, _dir, match, wt);
    const endT = tr ? tr.point.distanceTo(_origin) : wt;
    _hit.copy(_origin).addScaledVector(_dir, endT);
    player.vm.muzzle.getWorldPosition(_muzzle);
    spawnTracer(_muzzle, _hit, false, ev.weapon === 'op9' ? 0.035 : 0.02);
    if (tr) {
      spawnSparks(tr.point, 8, 'wall');
      spawnImpactFlash(tr.point, 0.4);
      hud.hitmarker(false);
      audio.playHit(false);
    } else if (wt < 160) {
      spawnSparks(_hit, 4, 'wall', _dir.clone().negate());
    }
    hud.updateTrainHUD(match.train);
    return;
  }

  const wallT = raycastWorld(_origin, _dir, match.mapData.colliders, 160) ?? 160;
  let bestT = wallT, bestE = null, bestHead = false;
  for (const e of match.entities) {
    if (e === player || !e.alive) continue;
    const h = hitTest(e, _origin, _dir);
    if (h && h.t < bestT) { bestT = h.t; bestE = e; bestHead = h.head; }
  }
  _hit.copy(_origin).addScaledVector(_dir, bestT);
  player.vm.muzzle.getWorldPosition(_muzzle);
  spawnTracer(_muzzle, _hit, false, ev.weapon === 'op9' ? 0.035 : 0.02);

  if (bestE) {
    const w = WEAPONS[ev.weapon];
    const dmg = Math.round(w.dmg * (bestHead ? w.hs : 1));
    // 目标处于无敌（重生护盾）时实际不造成伤害，伤害数字显示 0
    const invuln = (bestE.invulnT > 0) || (bestE.invuln > 0);
    spawnSparks(_hit, invuln ? 4 : 7, invuln ? 'wall' : 'blood');
    spawnImpactFlash(_hit, 0.35);
    if (invuln) {
      hud.damageNumber(_hit, 0, false);
      audio.playHit(false);
    } else {
      player.hits++;
      if (bestHead) player.headshots++;
      hud.hitmarker(bestHead);
      hud.damageNumber(_hit, dmg, bestHead);
      audio.playHit(bestHead);
      if (match.mode === 'online') {
        send({ t: 'hit', target: bestE.id, dmg, head: bestHead, w: ev.weapon });
      } else {
        const died = damageBot(bestE, dmg, bestHead, player);
        if (died) {
          deathBurst(_tmp.copy(bestE.pos).setY(bestE.pos.y + 1.1));
          registerKill(player, bestE, bestHead);
        }
      }
    }
  } else if (bestT < 160) {
    spawnSparks(_hit, 5, 'wall', _dir.clone().negate());
    spawnImpactFlash(_hit, 0.22);
  }
  if (match.mode === 'online') {
    send({ t: 'shot', o: [_muzzle.x, _muzzle.y, _muzzle.z], d: [_dir.x, _dir.y, _dir.z], w: ev.weapon });
  }
}

function resolveMelee(ev) {
  const match = app.match;
  player.shots++;
  _origin.set(player.pos.x, player.pos.y + player.eye, player.pos.z);
  _euler.set(ev.aimP, ev.aimY, 0, 'YXZ');
  _dir.set(0, 0, -1).applyEuler(_euler);
  const w = WEAPONS[ev.weapon];
  const range = w.range || 2.3;
  let bestT = range, bestE = null, bestHead = false;
  for (const e of match.entities) {
    if (e === player || !e.alive) continue;
    const h = hitTest(e, _origin, _dir);
    if (h && h.t < bestT) { bestT = h.t; bestE = e; bestHead = h.head; }
  }
  if (!bestE) return;
  _hit.copy(_origin).addScaledVector(_dir, bestT);
  const heavy = ev.mode === 'heavy';
  const base = heavy ? (w.heavyDmg || w.dmg) : w.dmg;
  const dmg = Math.round(base * (bestHead ? w.hs : 1));
  const invuln = (bestE.invulnT > 0) || (bestE.invuln > 0);
  spawnSparks(_hit, invuln ? 4 : (heavy ? 10 : 6), invuln ? 'wall' : 'blood');
  audio.playSwing(true);
  if (invuln) {
    hud.damageNumber(_hit, 0, false);
    return;
  }
  player.hits++;
  if (bestHead) player.headshots++;
  hud.hitmarker(bestHead);
  hud.damageNumber(_hit, dmg, bestHead);
  if (match.mode === 'online') {
    send({ t: 'hit', target: bestE.id, dmg, head: bestHead, w: ev.weapon });
  } else {
    const died = damageBot(bestE, dmg, bestHead, player);
    if (died) {
      deathBurst(_tmp.copy(bestE.pos).setY(bestE.pos.y + 1.1));
      registerKill(player, bestE, bestHead);
    }
  }
}

function processBotShot(bot, ev) {
  bot.model.group.updateMatrixWorld();
  bot.model.muzzle.getWorldPosition(_muzzle);
  audio.playShot('arx', bot.pos, _listener);
  const target = ev.target;
  if (ev.hit) {
    _hit.set(target.pos.x, target.pos.y + (target.crouch ? 1.0 : 1.35), target.pos.z);
    spawnTracer(_muzzle, _hit, true);
    if (target === player) {
      damagePlayer(ev.dmg, bot.pos);
      if (!player.alive) registerKill(bot, player, ev.head);
    } else {
      spawnSparks(_hit, 5, 'blood');
      const died = damageBot(target, ev.dmg, ev.head, bot);
      if (died) {
        deathBurst(_tmp.copy(target.pos).setY(target.pos.y + 1.1));
        registerKill(bot, target, ev.head);
      }
    }
  } else {
    _hit.set(
      target.pos.x + (Math.random() - 0.5) * 1.4,
      target.pos.y + 0.8 + Math.random() * 1.2,
      target.pos.z + (Math.random() - 0.5) * 1.4
    );
    spawnTracer(_muzzle, _hit, true);
  }
}

function registerKill(killer, victim, head) {
  killer.kills++;
  if (killer === player) {
    player.streak++;
    app.bestStreak = Math.max(app.bestStreak, player.streak);
    if (head) app.hsKills++;
    audio.playKill(head);
    const sub = player.streak >= 2 ? `${player.streak} 连杀` : '';
    hud.killBanner(head ? '爆头击杀' : '击杀', head, sub);
    if ([3, 5, 8, 12].includes(player.streak)) {
      hud.announce(player.streak >= 8 ? '无人能挡' : player.streak >= 5 ? '大杀特杀' : '三连杀', `${player.streak} KILL STREAK`);
      audio.playStreak(player.streak);
    }
  }
  hud.killFeed(killer === player ? settings.name : killer.name, victim === player ? settings.name : victim.name, head, killer === player, victim === player);
  if (victim !== player && victim.isBot) spawnPack(victim.id + ':' + victim.deaths, victim.pos.x, victim.pos.z);
  if (victim === player) {
    app.respawnT = RESPAWN_TIME;
    hud.showRespawn(killer === player ? '' : killer.name);
  }
  if (killer.kills >= app.match.target) endMatch(killer);
}

function respawnPlayer() {
  const spawn = pickSpawn(app.match.entities.filter(e => e !== player), player.lastSpawn);
  player.lastSpawn = spawn;
  const keep = { kills: player.kills, deaths: player.deaths, headshots: player.headshots, shots: player.shots, hits: player.hits };
  resetPlayer(spawn, settings.weapon, settings.secondary, yawToCenter(spawn[0], spawn[1]));
  Object.assign(player, keep);
  closeLoadoutWindow(false);
  hud.hideRespawn();
  audio.playRespawn();
  if (app.match.mode === 'online') send({ t: 'respawn', p: [spawn[0], 0, spawn[1]] });
}

// ============ 网络消息 ============
function onNetMessage(m) {
  switch (m.t) {
    case 'created':
    case 'joined':
      net.you = m.you; net.code = m.code; net.room = m.room;
      menus.renderRoom(m.room, net.you);
      menus.showMenu('netmenu');
      hud.toast(m.t === 'created' ? `房间 ${m.code} 已创建，把房间码发给队友` : `已加入房间 ${m.code}`);
      break;
    case 'lobby':
      net.room = m;
      if (app.state === 'menu' || app.state === 'end') menus.renderRoom(m, net.you);
      break;
    case 'error':
      hud.toast(m.msg, true);
      menus.setNetStatus(m.msg, 'err');
      break;
    case 'left':
      net.room = null; net.code = null;
      menus.showNetEntry();
      break;
    case 'start':
      net.room = { ...net.room, phase: 'match' };
      startOnline(m);
      break;
    case 'states': {
      if (!app.match || app.match.mode !== 'online') break;
      app.match.time = m.time;
      for (const p of m.players) {
        if (p.id === net.you) continue;
        let r = app.match.remotes.get(p.id);
        if (!r) r = addRemote(p.id, '玩家' + p.id);
        r.targetPos.set(p.p[0], p.p[1], p.p[2]);
        r.targetYaw = p.yaw;
        r.pitch = p.pitch || 0;
        r.crouch = !!(p.st && p.st.c);
        r.invuln = p.iv || 0;
        if (p.hp !== r.hp) { r.hp = p.hp; setTagHP(r.model, r.hp, !p.alive); }
        if (r.alive && !p.alive) { r.alive = false; r.deathT = 0; }
        if (!r.alive && p.alive) {
          r.alive = true; r.hp = 100;
          r.model.group.rotation.set(0, r.yaw, 0);
          r.model.group.visible = true;
          setTagHP(r.model, 100, false);
        }
      }
      break;
    }
    case 'shot': {
      if (!app.match || app.match.mode !== 'online') break;
      const o = new THREE.Vector3(...m.o);
      const d = new THREE.Vector3(...m.d);
      const t = raycastWorld(o, d, app.match.mapData.colliders, 120) ?? 120;
      _hit.copy(o).addScaledVector(d, Math.min(t, 120));
      spawnTracer(o, _hit, true, m.w === 'op9' ? 0.035 : 0.02);
      audio.playShot(m.w, o, _listener);
      break;
    }
    case 'damage': {
      if (!app.match) break;
      if (m.target === net.you) {
        player.hp = m.hp;
        player.streak = 0;
        const from = app.match.remotes.get(m.from);
        hud.damageFlash(from ? from.pos : null);
        audio.playHurt();
      } else {
        const r = app.match.remotes.get(m.target);
        if (r) { r.hp = m.hp; setTagHP(r.model, m.hp, false); }
      }
      break;
    }
    case 'kill': {
      if (!app.match) break;
      app.match.scores = m.scores;
      const killer = m.killer === net.you ? player : app.match.remotes.get(m.killer);
      const victim = m.victim === net.you ? player : app.match.remotes.get(m.victim);
      if (killer) killer.kills++;
      if (victim && victim !== player) { victim.deaths++; victim.alive = false; victim.deathT = 0; }
      if (m.victim === net.you) {
        player.hp = 0; player.alive = false; player.deaths++; player.streak = 0;
        app.respawnT = RESPAWN_TIME;
        hud.showRespawn(m.killerName);
        audio.playDeath();
      }
      if (m.killer === net.you) {
        player.streak++;
        app.bestStreak = Math.max(app.bestStreak, player.streak);
        if (m.head) app.hsKills++;
        audio.playKill(m.head);
        hud.killBanner(m.head ? '爆头击杀' : '击杀', m.head, player.streak >= 2 ? `${player.streak} 连杀` : '');
      }
      hud.killFeed(m.killerName, m.victimName, m.head, m.killer === net.you, m.victim === net.you);
      if (victim && victim !== player) deathBurst(_tmp.copy(victim.pos).setY(victim.pos.y + 1.1));
      break;
    }
    case 'respawn': {
      const r = app.match && app.match.remotes.get(m.id);
      if (r) {
        r.pos.set(m.p[0], m.p[1], m.p[2]);
        r.targetPos.copy(r.pos);
        r.alive = true; r.hp = 100; r.invuln = 1;
        r.model.group.rotation.set(0, r.yaw, 0);
        r.model.group.visible = true;
        setTagHP(r.model, 100, false);
      }
      break;
    }
    case 'pack':
      if (app.match) spawnPack(m.id, m.p[0], m.p[1]);
      break;
    case 'packgone':
      removePack(m.id);
      break;
    case 'heal': {
      if (!app.match) break;
      if (m.target === net.you) {
        player.hp = m.hp;
        audio.playPickup();
        hud.healFeedback(m.amount || PACK_HEAL);
      } else {
        const r = app.match.remotes.get(m.target);
        if (r) { r.hp = m.hp; setTagHP(r.model, m.hp, false); }
      }
      break;
    }
    case 'player_left': {
      const r = app.match && app.match.remotes.get(m.id);
      if (r) {
        r.model.release();
        world.scene.remove(r.model.group);
        app.match.remotes.delete(m.id);
        app.match.entities = app.match.entities.filter(e => e !== r);
      }
      app.match && (app.match.scores = m.scores);
      hud.toast('有玩家离开了对局', true);
      break;
    }
    case 'end':
      if (app.match && app.match.mode === 'online') endMatch(null, m.scores);
      break;
    case 'chat':
      hud.chat(m.from, m.msg, m.from === '系统');
      break;
  }
}

function onNetClose() {
  if (app.state === 'match' && app.match && app.match.mode === 'online') {
    hud.toast('与服务器断开连接', true);
    quitMatch();
  } else if (app.state === 'menu') {
    menus.setNetStatus('连接已断开', 'err');
    if (net.room) { net.room = null; menus.showNetEntry(); }
  }
}

// ============ 输入回调 ============
function onLockChange(locked) {
  if (app.state !== 'match') return;
  if (locked) {
    app.paused = false;
    app.restarting = false;
    menus.setModal('pause', false);
    menus.setModal('settings', false);
    $('clickplay').classList.add('hidden');
  } else if (!app.match.over && !app.loadoutOpen) {
    app.paused = true;
    if (app.restarting) {
      // 靶场 ESC 重开：指针因 ESC 解锁后显示点击继续层，而非暂停窗
      app.restarting = false;
      menus.setModal('pause', false);
      $('clickplay').classList.remove('hidden');
    } else {
      menus.setModal('pause', true);
    }
  }
}

function openLoadoutWindow() {
  if (app.loadoutOpen) return;
  app.loadoutOpen = true;
  menus.openLoadout();
  exitLock(); // 释放指针以便点击选择；仿真随之暂停，重生倒计时冻结
}

function closeLoadoutWindow(relock) {
  if (!app.loadoutOpen) return;
  app.loadoutOpen = false;
  menus.closeLoadout();
  if (relock && app.state === 'match' && app.match && !app.match.over) requestLock();
}

function onKey(e) {
  if (e.code === settings.binds.scoreboard && app.state === 'match') {
    e.preventDefault();
    hud.showScoreboard(true, scoreboardRows(), `${MAP_META[app.match.mapId].name} · ${app.match.mode === 'online' ? '联机死斗' : '单人死斗'}`);
  }
  const inTrain = app.match && app.match.mode === 'train';
  if (app.state === 'match' && app.match && e.code === 'KeyB' && (inTrain || (!player.alive && app.respawnT > 0))) {
    if (app.loadoutOpen) closeLoadoutWindow(true);
    else openLoadoutWindow();
  }
  if (e.code === 'Escape') {
    if (app.loadoutOpen) { closeLoadoutWindow(true); return; }
    const settingsOpen = !$('settings').classList.contains('hidden');
    const helpOpen = !$('help').classList.contains('hidden');
    if (settingsOpen || helpOpen) { menus.closeSettings(); menus.setModal('help', false); return; }
    if (app.state === 'match' && inTrain && !app.match.over) {
      app.restarting = true;
      startTrain();
      return;
    }
    menus.closeSettings();
    menus.setModal('help', false);
  }
}
function onKeyUp(e) {
  if (e.code === settings.binds.scoreboard && app.state === 'match') hud.showScoreboard(false);
}

function scoreboardRows() {
  const list = [...app.match.entities].sort((a, b) => b.kills - a.kills);
  return list.map(e => ({
    name: e === player ? settings.name : e.name,
    kills: e.kills, deaths: e.deaths, hs: e.headshots,
    acc: e.shots ? Math.round(e.hits / e.shots * 100) + '%' : '0%',
    ping: e === player ? (app.match.mode === 'online' ? net.ping + 'ms' : '本地') : (e.isBot ? 'BOT' : '--'),
    you: e === player, bot: e.isBot, dead: !e.alive
  }));
}

// ============ 菜单 API ============
const api = {
  onStart(mode) {
    if (mode === 'solo') startSolo();
    else if (mode === 'train') startTrain();
    else {
      menus.showMenu('netmenu');
      menus.showNetEntry();
      menus.setNetStatus('正在连接服务器…');
      connect().then(ok => {
        menus.setNetStatus(ok ? '已连接 · 创建或加入房间' : '无法连接服务器 — 请确认已通过 node server.js 启动', ok ? 'ok' : 'err');
      });
    }
  },
  onMapPreview(id) { if (app.state === 'menu' || app.state === 'end') loadPreviewMap(id); },
  inMatchPaused() { return app.state === 'match' && app.paused && app.match && !app.match.over; },
  inMatchTrain() { return !!(app.state === 'match' && app.match && app.match.mode === 'train' && !app.match.over); },
  onRestartTrain() {
    if (!app.match || app.match.mode !== 'train') return;
    app.paused = false;
    app.restarting = false;
    menus.setModal('pause', false);
    startTrain();
  },
  onResume() {
    audio.unlockAudio();
    app.paused = false;
    menus.setModal('pause', false);
    menus.setModal('settings', false);
    requestLock();
  },
  onQuitMatch() { quitMatch(); },
  onLoadoutClose() { closeLoadoutWindow(true); },
  onLoadoutChanged() {
    hud.refreshRespawnLoadout();
    if (app.match && app.match.mode === 'train') {
      applyLoadout(settings.weapon, settings.secondary);
      audio.playSwitch();
    }
  },
  onAgain() {
    if (app.match && app.match.mode === 'online') {
      if (net.room && net.room.host === net.you) send({ t: 'start' });
    } else if (app.match && app.match.mode === 'train') startTrain();
    else startSolo();
  },
  onEndMenu() {
    cleanupMatch();
    app.state = 'menu';
    app.paused = false;
    closeAllModals();
    loadPreviewMap(settings.map);
    menus.showMenu('mainmenu');
    menus.updateStatsStrip();
    if (net.room) { send({ t: 'leave' }); net.room = null; net.code = null; }
  },
  onCreateRoom(name) {
    menus.setNetStatus('创建房间中…');
    connect().then(ok => {
      if (!ok) { menus.setNetStatus('无法连接服务器', 'err'); return; }
      send({ t: 'create', name, map: settings.map });
    });
  },
  onJoinRoom(code, name) {
    if (!code) { menus.setNetStatus('请输入 4 位房间码', 'err'); return; }
    menus.setNetStatus('加入房间中…');
    connect().then(ok => {
      if (!ok) { menus.setNetStatus('无法连接服务器', 'err'); return; }
      send({ t: 'join', code, name });
    });
  },
  onLeaveRoom() {
    if (net.room) send({ t: 'leave' });
    net.room = null; net.code = null;
    menus.showNetEntry();
    menus.showMenu('mainmenu');
  },
  onRoomStart() {
    requestLock();
    send({ t: 'start' });
  },
  onSetMap(id) { send({ t: 'setmap', map: id }); }
};

// ============ 主循环（固定步长累积，低帧率下仍保持真实游戏速度） ============
let last = performance.now() / 1000;
let fpsAcc = 0, fpsFrames = 0, fpsTimer = 0;
let mmTimer = 0;
let simAcc = 0, simNow = performance.now() / 1000;
const STEP = 1 / 60;
const _prevPos = new THREE.Vector3();
let perfLastChange = 0, lowStreak = 0;

function loop() {
  requestAnimationFrame(loop);
  const now = performance.now() / 1000;
  const rawDt = now - last;
  let dt = rawDt;
  last = now;
  if (dt > 0.25) dt = 0.25;

  fpsAcc += rawDt; fpsFrames++; fpsTimer += rawDt;
  if (fpsTimer > 0.5) {
    const fps = Math.round(fpsFrames / fpsAcc);
    hud.setPerf(fps, app.match && app.match.mode === 'online' ? net.ping : null, world._perfTier);
    // 自适应画质：持续低帧降档（关泛光→降分辨率），高帧缓慢回升
    if (fps < 24) lowStreak++; else lowStreak = 0;
    if (lowStreak >= 2 && world._perfTier < 3 && now - perfLastChange > 2) {
      applyPerfTier(world._perfTier + 1); perfLastChange = now; lowStreak = 0;
    } else if (fps > 55 && world._perfTier > 0 && now - perfLastChange > 6) {
      applyPerfTier(world._perfTier - 1); perfLastChange = now;
    }
    fpsAcc = 0; fpsFrames = 0; fpsTimer = 0;
  }

  if (app.state === 'match' && app.match && !app.match.over) {
    if (!app.paused && (isLocked() || window.__aimforge.testMode)) {
      _prevPos.copy(player.pos);
      simAcc += dt;
      let n = 0;
      while (simAcc >= STEP && n < 16) {
        simNow += STEP;
        stepMatch(STEP, simNow);
        simAcc -= STEP;
        n++;
        if (!app.match || app.match.over) { simAcc = 0; break; }
      }
      if (simAcc > 0.25) simAcc = 0.25;
      if (app.match && !app.match.over) updateView(dt, Math.min(1, simAcc / STEP), _prevPos);
    } else {
      simAcc = 0;
      simNow = now;
      mouse.dx = mouse.dy = 0;
    }
    hud.updateHUD(app.match);
    mmTimer += dt;
    if (mmTimer > 0.1) { mmTimer = 0; hud.drawMinimap(app.match.mapData, app.match.entities); }
  } else if (app.state !== 'boot') {
    // 菜单环绕镜头
    app.orbitYaw += dt * 0.055;
    const r = 27;
    world.camera.fov = 58;
    world.camera.updateProjectionMatrix();
    world.camera.position.set(Math.sin(app.orbitYaw) * r, 13 + Math.sin(now * 0.2) * 1.2, Math.cos(app.orbitYaw) * r);
    world.camera.lookAt(0, 1.6, 0);
  }

  updateEffects(dt);
  renderFrame();
}

function stepMatch(dt, now) {
  const match = app.match;
  match.time -= dt;
  if (match.time <= 0) {
    if (match.mode === 'train') { endMatch(null); return; }
    const winner = [...match.entities].sort((a, b) => b.kills - a.kills)[0];
    endMatch(winner);
    return;
  }

  listenerUpdate();
  if (player.invulnT > 0) player.invulnT = Math.max(0, player.invulnT - dt);

  if (match.mode === 'train') {
    match.train.timeLeft = match.time;
    updateTraining(dt, now, match);
    const evs = updatePlayer(dt, now, match.mapData.colliders);
    for (const ev of evs) {
      if (ev.type === 'shot') resolvePlayerShot(ev);
      if (ev.type === 'melee') resolveMelee(ev);
    }
    hud.updateTrainHUD(match.train);
    return;
  }

  updatePacks(dt, now);
  const evs = updatePlayer(dt, now, match.mapData.colliders);
  for (const ev of evs) {
    if (ev.type === 'shot') resolvePlayerShot(ev);
    if (ev.type === 'melee') resolveMelee(ev);
    if (ev.type === 'hurt') hud.damageFlash(ev.from);
  }

  if (player.alive && player.hp < 100) {
    const got = pickPack(player.pos);
    if (got) {
      if (match.mode === 'solo') {
        player.hp = Math.min(100, player.hp + PACK_HEAL);
        audio.playPickup();
        hud.healFeedback(PACK_HEAL);
      } else {
        send({ t: 'pickup', id: got.id });
      }
    }
  }

  // 重生
  if (!player.alive) {
    app.respawnT -= dt;
    hud.updateRespawn(1 - app.respawnT / RESPAWN_TIME, app.respawnT);
    if (app.respawnT <= 0) respawnPlayer();
  }

  if (match.mode === 'solo') {
    for (const bot of match.bots) {
      const bes = updateBot(bot, dt, {
        entities: match.entities, colliders: match.mapData.colliders,
        spawns: match.mapData.spawns, waypoints: match.mapData.waypoints
      });
      for (const ev of bes) {
        if (ev.type === 'shot') processBotShot(bot, ev);
        else if (ev.type === 'step') audio.playStepAt(bot.pos, _listener, 0.9, ev.crouch);
      }
    }
  } else {
    // 远程玩家插值
    for (const r of match.remotes.values()) {
      if (!r.alive) {
        r.deathT += dt;
        r.model.tag.sprite.visible = false;
        r.model.group.rotation.z = Math.min(Math.PI / 2, r.deathT * 5);
        r.model.group.position.y = r.pos.y - Math.min(0.35, r.deathT * 0.5);
        if (r.deathT > 1.1) r.model.group.visible = false;
        continue;
      }
      const k = 1 - Math.exp(-13 * dt);
      _tmp.copy(r.pos);
      r.pos.lerp(r.targetPos, k);
      let dy = r.targetYaw - r.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      r.yaw += dy * k;
      const speed = _tmp.distanceTo(r.pos) / Math.max(dt, 1e-4);
      r.speedRatio = Math.min(1.4, speed / 5.6);
      r.model.group.position.copy(r.pos);
      r.model.animate(dt, speed, r.yaw, r.pitch, false);
      const rc = world.camera.position;
      r.model.setOutline(!(r.invuln > 0 && Math.floor(now * 12) % 2 === 0), proximityFade(Math.hypot(r.pos.x - rc.x, r.pos.z - rc.z)));
      updateTag(r.model, rc, false);
      r.stepDist += speed * dt;
      if (r.stepDist > 2.6) { r.stepDist = 0; audio.playStepAt(r.pos, _listener, 0.85, r.crouch); }
    }
    // 状态上报 15Hz
    if (now - match.lastStateSend > 0.066) {
      match.lastStateSend = now;
      send({
        t: 'state',
        p: [player.pos.x, player.pos.y, player.pos.z],
        yaw: player.yaw, pitch: player.pitch, hp: player.hp,
        w: currentWeapon().id,
        iv: player.invulnT > 0 ? 1 : 0,
        st: { c: player.crouchT > 0.5, a: !player.grounded }
      });
    }
  }
}

// 调试/测试接口
window.__aimforge = {
  get state() { return app.state; },
  get match() { return app.match; },
  player, settings, net, mouse, keys, world,
  saveSettings, syncKeyHints: menus.syncKeyHints,
  setEnemyHighlight, setEnemyTags,
  applyEnemyVisuals() { setEnemyHighlight(settings.enemyColor, settings.enemyGlow); setEnemyTags(settings.enemyTags); },
  get packCount() { return packCount(); },
  testMode: false,
  get paused() { return app.paused; },
  get locked() { return isLocked(); },
  get respawnT() { return app.respawnT; },
  get loadoutOpen() { return app.loadoutOpen; },
  openLoadout: openLoadoutWindow, closeLoadout: closeLoadoutWindow,
  get drawCalls() { return world.renderer ? world.renderer.info.render.calls : -1; },
  tracerInfo, renderFrame, updateView, updateEffects, clearEffects,
  spawnTracer, spawnSparks, spawnImpactFlash,
  startSolo, startTrain, quitMatch,
  pause() {
    if (app.state === 'match' && app.match && !app.match.over) {
      exitLock();
      app.paused = true;
      menus.setModal('pause', true);
    }
  },
  forceResume() {
    app.paused = false;
    menus.setModal('pause', false);
    $('clickplay').classList.add('hidden');
  },
  hurt(dmg) {
    const was = player.alive;
    damagePlayer(dmg, app.match && app.match.bots[0] ? app.match.bots[0].pos : null);
    if (was && !player.alive && app.match) { app.respawnT = RESPAWN_TIME; hud.showRespawn(''); }
  },
  killBot(i) {
    const bots = app.match ? app.match.bots : [];
    const b = bots[i] && bots[i].alive ? bots[i] : bots.find(x => x.alive);
    if (b && damageBot(b, 999, true, player)) registerKill(player, b, true);
  },
  teleport(x, z) { player.pos.set(x, 0, z); },
  stepSim(n = 1) {
    if (!app.match || app.match.over) return;
    for (let i = 0; i < n; i++) {
      simNow += STEP;
      stepMatch(STEP, simNow);
      if (!app.match || app.match.over) break;
    }
  },
  endNow() { if (app.match) endMatch(player); }
};

boot();