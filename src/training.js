import * as THREE from 'three/webgpu';
import { world } from './world.js';
import { raySphere, raycastWorld } from './physics.js';
import { settings } from './settings.js';

// 练枪项目定义：纯靶场训练，无敌人反击，限时计分
export const DRILLS = [
  { id: 'grid3', name: '网格 3×3', en: 'GRIDSHOT', desc: '3×3 网格中同时 3 个靶标，击碎即刷新', points: 100,
    icon: '<svg viewBox="0 0 24 24"><g fill="currentColor"><circle cx="5" cy="5" r="2.4"/><circle cx="12" cy="5" r="2.4"/><circle cx="19" cy="5" r="2.4"/><circle cx="5" cy="12" r="2.4"/><circle cx="12" cy="12" r="2.4"/><circle cx="19" cy="12" r="2.4"/><circle cx="5" cy="19" r="2.4"/><circle cx="12" cy="19" r="2.4"/><circle cx="19" cy="19" r="2.4"/></g></svg>' },
  { id: 'six', name: '六目标', en: 'SIXSHOT', desc: '六个固定靶标同时存在，快速切换瞄准', points: 100,
    icon: '<svg viewBox="0 0 24 24"><g fill="currentColor"><circle cx="6" cy="7" r="2.6"/><circle cx="12" cy="7" r="2.6"/><circle cx="18" cy="7" r="2.6"/><circle cx="6" cy="17" r="2.6"/><circle cx="12" cy="17" r="2.6"/><circle cx="18" cy="17" r="2.6"/></g></svg>' },
  { id: 'micro', name: '微调甩枪', en: 'MICROFLICK', desc: '小靶标随机偏移，练习精细微调与甩枪', points: 150,
    icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.4" fill="none" opacity=".5"/></svg>' },
  { id: 'dynamic', name: '动态目标', en: 'MOVING', desc: '靶标横向移动，预判提前量命中', points: 120,
    icon: '<svg viewBox="0 0 24 24"><circle cx="9" cy="12" r="3.4" fill="currentColor"/><path d="M15 8l4 4-4 4M19 12h-6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
  { id: 'track', name: '跟枪', en: 'TRACKING', desc: '准星持续贴合移动靶标，累计贴合时间', points: 0,
    icon: '<svg viewBox="0 0 24 24"><path d="M3 17c4-8 14-8 18 0" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="12" cy="11" r="3" fill="currentColor"/><path d="M12 2v3M12 19v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
  { id: 'preaim', name: '架枪预瞄', en: 'PRE-AIM', desc: '头线高度随机出靶，练习预瞄与爆头', points: 130,
    icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="3.2" fill="currentColor"/><path d="M5 21c0-4 3.2-7 7-7s7 3 7 7" fill="currentColor" opacity=".55"/><path d="M3 7h3M18 7h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' }
];
export const DRILL_IDS = DRILLS.map(d => d.id);
export const DRILL_BY_ID = Object.fromEntries(DRILLS.map(d => [d.id, d]));

const sphereGeo = new THREE.SphereGeometry(1, 22, 16);
const ringGeo = new THREE.TorusGeometry(1, 0.055, 8, 40);
const coreGeo = new THREE.SphereGeometry(1, 16, 12);

const SPAWN_DUR = 0.22;
// 出生回弹：0→1 带轻微过冲，让靶标「弹出来」而非硬切，击碎后刷新清晰可感
function easeOutBack(k) {
  const c1 = 1.70158, c3 = c1 + 1, t = k - 1;
  return 1 + c3 * t * t * t + c1 * t * t;
}

const TARGET_COLOR = '#0fb5ba';
const TRACK_COLOR = '#f5a524';
const TRACK_ON_COLOR = '#16b981';

function makeTarget(radius, color) {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.5, roughness: 0.35, metalness: 0.1 });
  const orb = new THREE.Mesh(sphereGeo, mat);
  orb.scale.setScalar(radius);
  group.add(orb);
  const coreMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85 });
  const core = new THREE.Mesh(coreGeo, coreMat);
  core.scale.setScalar(radius * 0.42);
  group.add(core);
  const ringMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: color, emissiveIntensity: 0.9, roughness: 0.5 });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.scale.setScalar(radius * 1.35);
  group.add(ring);
  group.userData = { orb, core, ring, mat, ringMat, coreMat };
  return group;
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _c = new THREE.Vector3();
const _p = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _to = new THREE.Vector3();
const _euler = new THREE.Euler();

// 在玩家正前方建立一个靶面，所有靶标分布其上
function planeBasis(train) {
  const yaw = train.yaw;
  _f.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  _r.set(Math.cos(yaw), 0, -Math.sin(yaw));
  _c.copy(train.origin).addScaledVector(_f, train.dist);
  _c.y += train.height;
}
function cellPos(x, y, out) {
  planeBasis(currentTrain);
  out.copy(_c).addScaledVector(_r, x);
  out.y += y;
  return out;
}

let currentTrain = null;

const EYE = 1.62;
const _eye = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _dir = new THREE.Vector3();

// 各项目靶标「实际可能出现的位置」探针（靶面局部坐标），选址时逐一校验视线，
// 保证生成 / 移动到的每个靶标都可见可打，而非仅校验包围盒角点。
function drillProbes(id) {
  const pts = [];
  if (id === 'grid3') {
    for (const x of [-3.0, 0, 3.0]) for (const y of [-1.6, 0, 1.6]) pts.push([x, y]);
  } else if (id === 'six') {
    for (const x of [-3.2, 0, 3.2]) for (const y of [-1.3, 1.3]) pts.push([x, y]);
  } else if (id === 'preaim') {
    for (const x of [-4.0, -2.2, 2.2, 4.0]) pts.push([x, 0]);
  } else if (id === 'micro') {
    for (let x = -2.2; x <= 2.21; x += 0.55) for (let y = -1.3; y <= 1.31; y += 0.65) pts.push([x, y]);
  } else if (id === 'dynamic') {
    for (const y of [-1.3, 0, 1.3]) for (let x = -4.2; x <= 4.21; x += 0.6) pts.push([x, y]);
  } else if (id === 'track') {
    for (let i = 0; i < 80; i++) {
      const t = i / 80 * Math.PI * 8;
      pts.push([3.8 * Math.sin(t * 0.75), 1.15 * Math.sin(t * 1.25 + 1)]);
    }
  }
  return pts;
}

function standable(x, z, colliders) {
  for (const c of colliders) {
    if (x + 0.35 > c.x0 && x - 0.35 < c.x1 && z + 0.35 > c.z0 && z - 0.35 < c.z1 && c.y1 > 0.3 && c.y0 < 1.8) return false;
  }
  return true;
}

// 在地图中寻找一处「整片靶区都看得见」的站位 + 朝向 + 距离，避免靶标生成在掩体后。
// 候选站位 = 复活点 + 内部网格，逐方向逐距离校验所有靶标探针的视线。
function findClearSetup(match, drillId) {
  const colliders = match.mapData.colliders;
  const half = match.mapData.half;
  const probes = drillProbes(drillId);
  let maxAbs = 0;
  for (const [x, y] of probes) maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y));
  const cands = [...match.mapData.spawns];
  for (let x = -17.5; x <= 17.5; x += 3.5) for (let z = -17.5; z <= 17.5; z += 3.5) cands.push([x, z]);
  for (const dist of [10, 8, 6.5, 5]) {
    for (const sp of cands) {
      if (Math.abs(sp[0]) > half - 1 || Math.abs(sp[1]) > half - 1) continue;
      if (!standable(sp[0], sp[1], colliders)) continue;
      for (let k = 0; k < 16; k++) {
        const yaw = k * Math.PI / 8;
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const cx = sp[0] + fx * dist, cz = sp[1] + fz * dist;
        if (Math.abs(cx) + maxAbs > half - 0.6 || Math.abs(cz) + maxAbs > half - 0.6) continue;
        let clear = true;
        for (const [px, py] of probes) {
          _pt.set(cx + rx * px, 1.7 + py, cz + rz * px);
          _eye.set(sp[0], EYE, sp[1]);
          _dir.subVectors(_pt, _eye);
          const d = _dir.length();
          _dir.normalize();
          if (raycastWorld(_eye, _dir, colliders, d) !== null) { clear = false; break; }
        }
        if (clear) return { spawn: sp, yaw, dist };
      }
    }
  }
  return { spawn: match.mapData.spawns[0], yaw: 0, dist: 5 };
}

export function initTraining(match, drillId, duration) {
  const drill = DRILL_BY_ID[drillId] || DRILL_BY_ID.grid3;
  const setup = findClearSetup(match, drill.id);
  const train = {
    drill: drill.id, def: drill, duration, timeLeft: duration,
    score: 0, hits: 0, shots: 0, onTargetT: 0, onTarget: false,
    targets: [], origin: new THREE.Vector3(setup.spawn[0], 0, setup.spawn[1]),
    yaw: setup.yaw, dist: setup.dist, height: 1.7, t: 0, cells: []
  };
  match.train = train;
  currentTrain = train;
  match.time = duration;
  match.target = 0;

  if (drill.id === 'grid3') {
    for (const x of [-3.0, 0, 3.0]) for (const y of [-1.6, 0, 1.6]) train.cells.push([x, y]);
    spawnMany(train, 3, 0.5, TARGET_COLOR);
  } else if (drill.id === 'six') {
    for (const x of [-3.2, 0, 3.2]) for (const y of [-1.3, 1.3]) train.cells.push([x, y]);
    for (const cell of train.cells) addTarget(train, cell[0], cell[1], 0.42, TARGET_COLOR, { cell });
  } else if (drill.id === 'micro') {
    spawnMany(train, 1, 0.24, TARGET_COLOR);
  } else if (drill.id === 'dynamic') {
    for (let i = 0; i < 3; i++) {
      const y = -1.3 + i * 1.3;
      const t = addTarget(train, (Math.random() - 0.5) * 8.4, y, 0.45, TARGET_COLOR, {});
      t.vx = (Math.random() < 0.5 ? -1 : 1) * (2.2 + Math.random() * 1.6);
      t.baseY = y;
    }
  } else if (drill.id === 'track') {
    const t = addTarget(train, 0, 0, 0.55, TRACK_COLOR, {});
    t.tracking = true;
  } else if (drill.id === 'preaim') {
    spawnMany(train, 1, 0.3, TARGET_COLOR);
  }
  orientTargets(train);
  return train;
}

function orientTargets(train) {
  _p.copy(train.origin); _p.y += 1.6;
  for (const t of train.targets) t.group.lookAt(_p);
}

function addTarget(train, x, y, baseRadius, color, opts) {
  const radius = baseRadius * settings.targetSize;
  const group = makeTarget(radius, color);
  const pos = new THREE.Vector3();
  cellPos(x, y, pos);
  group.position.copy(pos);
  group.scale.setScalar(0);
  world.scene.add(group);
  const t = {
    group, pos, radius, baseRadius, x, y, alive: true, respawnT: 0, scale: 1,
    spawnT: SPAWN_DUR, popT: 0,
    vx: 0, baseY: y, phase: Math.random() * Math.PI * 2, tracking: false,
    cell: opts.cell || null, color
  };
  train.targets.push(t);
  return t;
}

function freeCells(train) {
  const used = new Set(train.targets.filter(t => t.alive && t.cell).map(t => t.cell[0] + ',' + t.cell[1]));
  return train.cells.filter(c => !used.has(c[0] + ',' + c[1]));
}

function spawnMany(train, n, radius, color) {
  for (let i = 0; i < n; i++) spawnOne(train, radius, color);
}

function spawnOne(train, radius, color) {
  const id = train.drill;
  if (id === 'grid3') {
    const free = freeCells(train);
    const cell = free.length ? free[Math.floor(Math.random() * free.length)] : train.cells[Math.floor(Math.random() * train.cells.length)];
    addTarget(train, cell[0], cell[1], radius, color, { cell });
  } else if (id === 'micro') {
    addTarget(train, (Math.random() - 0.5) * 4.4, (Math.random() - 0.5) * 2.6, radius, color, {});
  } else if (id === 'preaim') {
    const xs = [-4.0, -2.2, 2.2, 4.0];
    addTarget(train, xs[Math.floor(Math.random() * xs.length)], 0, radius, color, {});
  } else {
    addTarget(train, (Math.random() - 0.5) * 8.4, (Math.random() - 0.5) * 2.6, radius, color, {});
  }
  orientTargets(train);
}

// 命中解算：返回最近命中靶标（须近于墙面），计分并触发刷新
export function resolveTrainShot(origin, dir, match, maxDist = Infinity) {
  const train = match.train;
  if (!train) return null;
  let bestT = Infinity, best = null;
  for (const t of train.targets) {
    if (!t.alive) continue;
    const hit = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, t.pos.x, t.pos.y, t.pos.z, t.radius);
    if (hit < bestT && hit < maxDist) { bestT = hit; best = t; }
  }
  if (!best) return null;
  const point = new THREE.Vector3().copy(origin).addScaledVector(dir, bestT);
  train.hits++;
  if (train.drill !== 'track') {
    train.score += train.def.points;
    popTarget(train, best);
  } else {
    train.score += 40; // 跟枪中命中给少量奖励
  }
  return { point, target: best, head: false };
}

function popTarget(train, t) {
  t.alive = false;
  // 六目标固定靶位：留足消失间隔，击碎后明显空出一拍再回弹刷新，避免「一直显示」
  t.respawnT = train.drill === 'six' ? 0.5 : 0.12;
  t.popT = 0.14;
}

export function updateTraining(dt, now, match) {
  const train = match.train;
  if (!train) return;
  train.t += dt;
  const id = train.drill;

  for (const t of train.targets) {
    // 击碎收缩动画
    if (t.popT > 0) {
      t.popT -= dt;
      const k = Math.max(0, t.popT / 0.14);
      t.group.scale.setScalar(k);
      if (t.popT <= 0) t.group.visible = false;
    }
    // 刷新倒计时
    if (!t.alive) {
      t.respawnT -= dt;
      if (t.respawnT <= 0) respawnTarget(train, t);
      continue;
    }
    // 出生回弹动画
    if (t.spawnT > 0) {
      t.spawnT -= dt;
      const k = Math.min(1, 1 - Math.max(0, t.spawnT) / SPAWN_DUR);
      t.group.scale.setScalar(t.spawnT <= 0 ? 1 : Math.max(0, easeOutBack(k)));
    }
    // 移动靶
    if (id === 'dynamic') {
      t.x += t.vx * dt;
      if (t.x > 4.2) { t.x = 4.2; t.vx = -Math.abs(t.vx); }
      if (t.x < -4.2) { t.x = -4.2; t.vx = Math.abs(t.vx); }
      cellPos(t.x, t.baseY, t.pos);
      t.group.position.copy(t.pos);
    } else if (id === 'track' && t.tracking) {
      t.x = 3.8 * Math.sin(train.t * 0.75);
      t.y = 1.15 * Math.sin(train.t * 1.25 + 1);
      cellPos(t.x, t.y, t.pos);
      t.group.position.copy(t.pos);
    }
    // 呼吸脉冲
    const pulse = 1 + Math.sin(train.t * 3 + t.phase) * 0.05;
    t.group.userData.orb.scale.setScalar(t.radius * pulse);
    t.group.userData.ring.rotation.z += dt * 0.8;
  }

  // 跟枪：准星贴合判定
  if (id === 'track') {
    const t = train.targets.find(x => x.tracking && x.alive);
    train.onTarget = false;
    if (t) {
      const cam = world.camera;
      _aim.set(0, 0, -1).applyQuaternion(cam.quaternion);
      _to.subVectors(t.pos, cam.position);
      const dist = _to.length();
      _to.normalize();
      const dot = Math.max(-1, Math.min(1, _aim.dot(_to)));
      const ang = Math.acos(dot);
      const thresh = Math.atan2(t.radius, dist) * 1.15;
      if (ang < thresh) {
        train.onTarget = true;
        train.onTargetT += dt;
        train.score = Math.floor(train.onTargetT * 100);
        t.group.userData.mat.emissive.set(TRACK_ON_COLOR);
        t.group.userData.mat.color.set(TRACK_ON_COLOR);
        t.group.userData.ringMat.emissive.set(TRACK_ON_COLOR);
      } else {
        t.group.userData.mat.emissive.set(TRACK_COLOR);
        t.group.userData.mat.color.set(TRACK_COLOR);
        t.group.userData.ringMat.emissive.set(TRACK_COLOR);
      }
    }
  }
}

function respawnTarget(train, t) {
  const id = train.drill;
  if (id === 'six') {
    // 固定靶位原地回弹刷新
    t.alive = true; t.group.visible = true; t.popT = 0;
    t.spawnT = SPAWN_DUR; t.group.scale.setScalar(0);
    return;
  }
  // 移除旧靶，按项目规则生成新靶
  removeTarget(train, t);
  if (id === 'grid3') spawnOne(train, 0.5, TARGET_COLOR);
  else if (id === 'micro') spawnOne(train, 0.24, TARGET_COLOR);
  else if (id === 'preaim') spawnOne(train, 0.3, TARGET_COLOR);
  else if (id === 'dynamic') {
    const nt = addTarget(train, (Math.random() - 0.5) * 8.4, t.baseY, 0.45, TARGET_COLOR, {});
    nt.vx = (Math.random() < 0.5 ? -1 : 1) * (2.2 + Math.random() * 1.6);
    nt.baseY = t.baseY;
    orientTargets(train);
  }
}

function removeTarget(train, t) {
  world.scene.remove(t.group);
  t.group.userData.mat.dispose();
  t.group.userData.ringMat.dispose();
  t.group.userData.coreMat.dispose();
  const i = train.targets.indexOf(t);
  if (i >= 0) train.targets.splice(i, 1);
}

export function cleanupTraining(match) {
  if (!match || !match.train) return;
  for (const t of match.train.targets) {
    world.scene.remove(t.group);
    t.group.userData.mat.dispose();
    t.group.userData.ringMat.dispose();
    t.group.userData.coreMat.dispose();
  }
  match.train.targets = [];
  match.train = null;
  currentTrain = null;
}

// 设置中调整靶标大小：实时重算当前所有靶标的半径与外观（命中判定同步使用新半径）
export function refreshTargetSizes() {
  if (!currentTrain) return;
  for (const t of currentTrain.targets) {
    t.radius = t.baseRadius * settings.targetSize;
    t.group.userData.core.scale.setScalar(t.radius * 0.42);
    t.group.userData.ring.scale.setScalar(t.radius * 1.35);
    t.group.userData.orb.scale.setScalar(t.radius);
  }
}

export function trainAccuracy(train) {
  if (train.drill === 'track') return train.duration ? Math.min(1, train.onTargetT / train.duration) : 0;
  return train.shots ? train.hits / train.shots : 0;
}

export function trainResult(match) {
  const train = match.train;
  const acc = trainAccuracy(train);
  return {
    drill: train.drill, name: train.def.name, score: train.score,
    hits: train.hits, shots: train.shots, acc, duration: train.duration,
    onTargetT: train.onTargetT, tracking: train.drill === 'track'
  };
}