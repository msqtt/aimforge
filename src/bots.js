import * as THREE from 'three/webgpu';
import { createHumanoid, setTagHP, proximityFade, updateTag } from './entities.js';
import { moveEntity, hasLOS } from './physics.js';
import { world } from './world.js';
import { INVULN_TIME } from './player.js';

export const DIFFS = [
  { name: '新兵', reaction: 0.55, acc: 0.2, head: 0.05, dmgMul: 0.7, burst: [2, 4], speed: 2.4 },
  { name: '老兵', reaction: 0.34, acc: 0.34, head: 0.12, dmgMul: 1.0, burst: [3, 5], speed: 2.9 },
  { name: '精英', reaction: 0.2, acc: 0.5, head: 0.26, dmgMul: 1.15, burst: [4, 7], speed: 3.3 }
];

const BOT_NAMES = ['夜枭', '猎隼', '赤狼', '黑豹', '苍鹰', '毒蛇', '狂鲨', '猛虎', '灵狐', '孤熊', '霜牙', '捷豹'];
const BOT_COLORS = ['#c9544a', '#3a8a8a', '#b08a3a', '#7a5ab0', '#4a7a3a', '#b04a6a', '#3a6ab0', '#8a6a4a', '#5a8a6a', '#a05a3a'];

const _v = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _teye = new THREE.Vector3();

export function createBot(index, difficulty, spawn) {
  const d = DIFFS[difficulty];
  const color = BOT_COLORS[index % BOT_COLORS.length];
  const name = BOT_NAMES[index % BOT_NAMES.length];
  const model = createHumanoid(name, color, '#f5a524');
  world.scene.add(model.group);
  const bot = {
    id: 'bot' + index, name, isBot: true, color,
    pos: new THREE.Vector3(spawn[0], 0, spawn[1]),
    vel: new THREE.Vector3(),
    yaw: Math.random() * Math.PI * 2, pitch: 0,
    hp: 100, alive: true, crouch: false, invulnT: INVULN_TIME,
    model, d,
    state: 'patrol', target: null, waypoint: null,
    reactionT: 0, fireT: 0, burstLeft: 0, pauseT: 0,
    strafeDir: Math.random() < 0.5 ? 1 : -1, strafeT: 0, decideT: 0, stuckT: 0,
    respawnT: 0, deathT: 0,
    kills: 0, deaths: 0, headshots: 0, shots: 0, hits: 0,
    speedRatio: 0, stepDist: 0, events: []
  };
  model.group.position.copy(bot.pos);
  return bot;
}

export function removeBot(bot) {
  bot.model.release();
  world.scene.remove(bot.model.group);
}

function eyeOf(e, out) {
  return out.set(e.pos.x, e.pos.y + (e.crouch ? 1.0 : 1.55), e.pos.z);
}

export function respawnBot(bot, spawns, entities) {
  let best = null, bestScore = -Infinity;
  for (const s of spawns) {
    if (bot.lastSpawn && s[0] === bot.lastSpawn[0] && s[1] === bot.lastSpawn[1]) continue;
    let minD = Infinity;
    for (const e of entities) {
      if (e === bot || !e.alive) continue;
      minD = Math.min(minD, Math.hypot(e.pos.x - s[0], e.pos.z - s[1]));
    }
    if (minD === Infinity) minD = 30;
    // 距离主导：bot 复活尽量远离玩家与其他 bot，避免贴脸蹲守
    const score = minD * 3 + Math.random() * 1.2;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  if (!best) best = spawns[Math.floor(Math.random() * spawns.length)];
  bot.lastSpawn = best;
  bot.pos.set(best[0], 0, best[1]);
  bot.vel.set(0, 0, 0);
  bot.hp = 100; bot.alive = true;
  bot.invulnT = INVULN_TIME;
  bot.state = 'patrol'; bot.target = null; bot.deathT = 0;
  bot.model.group.rotation.set(0, bot.yaw, 0);
  bot.model.group.visible = true;
  setTagHP(bot.model, 100, false);
}

export function updateBot(bot, dt, ctx) {
  const ev = bot.events;
  ev.length = 0;
  const { entities, colliders, spawns, waypoints } = ctx;

  if (!bot.alive) {
    bot.deathT += dt;
    bot.model.tag.sprite.visible = false;
    const g = bot.model.group;
    g.rotation.z = Math.min(Math.PI / 2, bot.deathT * 5) * (bot.id.charCodeAt(3) % 2 ? 1 : -1);
    g.position.y = -Math.min(0.35, bot.deathT * 0.5);
    if (bot.deathT > 1.1) g.visible = false;
    bot.respawnT -= dt;
    if (bot.respawnT <= 0) respawnBot(bot, spawns, entities);
    return ev;
  }

  bot.decideT -= dt;
  if (bot.invulnT > 0) bot.invulnT = Math.max(0, bot.invulnT - dt);
  if (bot.decideT <= 0) {
    bot.decideT = 0.4 + Math.random() * 0.3;
    let best = null, bestD = 46;
    eyeOf(bot, _eye);
    for (const e of entities) {
      if (e === bot || !e.alive) continue;
      const d = bot.pos.distanceTo(e.pos);
      if (d < bestD) {
        eyeOf(e, _teye);
        if (hasLOS(_eye, _teye, colliders)) { best = e; bestD = d; }
      }
    }
    if (best !== bot.target) {
      bot.target = best;
      bot.reactionT = bot.d.reaction * (0.8 + Math.random() * 0.5);
      bot.burstLeft = 0;
      bot.pauseT = 0;
    }
  }

  const target = bot.target && bot.target.alive ? bot.target : null;
  let moveX = 0, moveZ = 0, speed = bot.d.speed;

  if (target) {
    const dx = target.pos.x - bot.pos.x, dz = target.pos.z - bot.pos.z;
    const dist = Math.hypot(dx, dz);
    const targetYaw = Math.atan2(-dx, -dz);
    let dy = targetYaw - bot.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    bot.yaw += dy * Math.min(1, dt * 9);
    bot.pitch = Math.atan2((target.pos.y + 1.1) - (bot.pos.y + 1.5), dist) * 0.6;

    bot.reactionT -= dt;
    bot.strafeT -= dt;
    if (bot.strafeT <= 0) {
      bot.strafeT = 0.6 + Math.random() * 0.9;
      bot.strafeDir = Math.random() < 0.5 ? 1 : -1;
    }
    // 横向游走 + 距离控制
    const nx = dx / (dist || 1), nz = dz / (dist || 1);
    moveX = -nz * bot.strafeDir;
    moveZ = nx * bot.strafeDir;
    if (dist > 20) { moveX += nx * 0.8; moveZ += nz * 0.8; }
    else if (dist < 6) { moveX -= nx * 0.9; moveZ -= nz * 0.9; }
    speed = bot.d.speed * 0.85;

    // 射击
    if (bot.reactionT <= 0 && dist < 42) {
      bot.fireT -= dt;
      if (bot.burstLeft <= 0) {
        bot.pauseT -= dt;
        if (bot.pauseT <= 0) {
          bot.burstLeft = bot.d.burst[0] + Math.floor(Math.random() * (bot.d.burst[1] - bot.d.burst[0] + 1));
        }
      } else if (bot.fireT <= 0) {
        bot.fireT = 60 / 540;
        bot.burstLeft--;
        if (bot.burstLeft <= 0) bot.pauseT = 0.45 + Math.random() * 0.7;
        bot.shots++;
        eyeOf(bot, _eye);
        eyeOf(target, _teye);
        if (hasLOS(_eye, _teye, colliders)) {
          const movePenalty = 1 - Math.min(0.5, (target.speedRatio || 0) * 0.42);
          const distFactor = Math.max(0.3, 1.35 - dist / 38);
          const chance = bot.d.acc * movePenalty * distFactor * (target.crouch ? 0.85 : 1);
          const hit = Math.random() < chance;
          const head = hit && Math.random() < bot.d.head;
          const dmg = Math.round(33 * bot.d.dmgMul * (head ? 4 : 1));
          if (hit) bot.hits++;
          if (head) bot.headshots++;
          ev.push({ type: 'shot', target, hit, head, dmg, dist });
        }
      }
    }
  } else {
    // 巡逻
    if (!bot.waypoint || bot.pos.distanceTo(_v.set(bot.waypoint[0], 0, bot.waypoint[1])) < 1.2) {
      bot.waypoint = waypoints[Math.floor(Math.random() * waypoints.length)];
    }
    const dx = bot.waypoint[0] - bot.pos.x, dz = bot.waypoint[1] - bot.pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    moveX = dx / dist; moveZ = dz / dist;
    speed = 3.0;
    const targetYaw = Math.atan2(-moveX, -moveZ);
    let dy = targetYaw - bot.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    bot.yaw += dy * Math.min(1, dt * 6);
    bot.pitch *= Math.max(0, 1 - dt * 4);
  }

  const ml = Math.hypot(moveX, moveZ);
  if (ml > 0) { moveX /= ml; moveZ /= ml; }
  bot.vel.x += (moveX * speed - bot.vel.x) * Math.min(1, dt * 10);
  bot.vel.z += (moveZ * speed - bot.vel.z) * Math.min(1, dt * 10);
  bot.vel.y -= 15 * dt;
  const res = moveEntity(bot.pos, bot.vel, dt, 0.35, 1.8, colliders);
  if (res.hitWall && ml > 0) {
    bot.stuckT += dt;
    if (bot.stuckT > 0.5) {
      bot.stuckT = 0;
      bot.waypoint = waypoints[Math.floor(Math.random() * waypoints.length)];
      bot.strafeDir *= -1;
    }
  } else bot.stuckT = 0;

  bot.speedRatio = Math.hypot(bot.vel.x, bot.vel.z) / 5.6;
  bot.stepDist += Math.hypot(bot.vel.x, bot.vel.z) * dt;
  if (bot.stepDist > 2.6) { bot.stepDist = 0; ev.push({ type: 'step', crouch: bot.crouch }); }
  bot.model.group.position.copy(bot.pos);
  bot.model.animate(dt, Math.hypot(bot.vel.x, bot.vel.z), bot.yaw, bot.pitch, false);
  const cam = world.camera.position;
  const fade = proximityFade(Math.hypot(bot.pos.x - cam.x, bot.pos.z - cam.z));
  bot.model.setOutline(!(bot.invulnT > 0 && Math.floor(bot.invulnT * 12) % 2 === 0), fade);
  updateTag(bot.model, cam, false);
  return ev;
}

export function damageBot(bot, dmg, head, attacker) {
  if (!bot.alive || bot.invulnT > 0) return false;
  bot.hp -= dmg;
  setTagHP(bot.model, bot.hp, false);
  if (bot.hp <= 0) {
    bot.hp = 0;
    bot.alive = false;
    bot.deaths++;
    bot.respawnT = 3;
    bot.deathT = 0;
    bot.target = null;
    setTagHP(bot.model, 0, true);
    return true;
  }
  // 被击中后转向攻击者
  if (attacker && attacker.alive) {
    bot.target = attacker;
    bot.reactionT = Math.min(bot.reactionT, bot.d.reaction * 0.6);
  }
  return false;
}