import * as THREE from 'three/webgpu';
import { sharedBox } from './world.js';

export const WEAPONS = {
  arx: {
    name: 'ARX 守卫', type: '突击步枪', caliber: '7.62 · 全自动',
    dmg: 33, hs: 4, rpm: 585, mag: 25, reload: 2.2, auto: true,
    adsFov: 56, accent: '#0fb5ba',
    spread: { base: 0.22, bloom: 0.17, max: 2.8, move: 2.4, air: 3.2 },
    recoil: { pitch: 0.3, ramp: 0.024, recover: 3.2 }, moveMul: 0.82,
    desc: '一击爆头 · 压枪扫射'
  },
  phm: {
    name: 'PHM 幻影', type: '突击步枪', caliber: '5.56 · 全自动',
    dmg: 28, hs: 4, rpm: 660, mag: 30, reload: 2.0, auto: true,
    adsFov: 58, accent: '#2de2e6', suppressed: true,
    spread: { base: 0.24, bloom: 0.12, max: 2.2, move: 2.0, air: 2.8 },
    recoil: { pitch: 0.22, ramp: 0.018, recover: 3.6 }, moveMul: 0.84,
    desc: '消音低后坐 · 泼水压制'
  },
  spc: {
    name: 'SPC 蜂群', type: '冲锋枪', caliber: '9mm · 全自动',
    dmg: 22, hs: 3.5, rpm: 800, mag: 30, reload: 2.0, auto: true,
    adsFov: 62, accent: '#16b981',
    spread: { base: 0.35, bloom: 0.1, max: 2.4, move: 1.3, air: 2.2 },
    recoil: { pitch: 0.16, ramp: 0.014, recover: 4.2 }, moveMul: 0.92,
    desc: '跑打友好 · 近战泼水'
  },
  op9: {
    name: 'OP-9 长弓', type: '狙击步枪', caliber: '.50 · 栓动',
    dmg: 150, hs: 1.7, rpm: 40, mag: 5, reload: 3.2, auto: false,
    adsFov: 22, accent: '#f5a524', scope: true,
    spread: { base: 5.5, bloom: 0, max: 6, move: 6, air: 8 },
    recoil: { pitch: 1.7, ramp: 0, recover: 2.2 }, moveMul: 0.76,
    desc: '开镜一击必杀 · 架点之王'
  },
  shf: {
    name: 'SHF 法官', type: '沙漠之鹰', caliber: '.50 AE · 半自动',
    dmg: 55, hs: 3, rpm: 160, mag: 6, reload: 2.0, auto: false, noAds: true,
    adsFov: 60, accent: '#8b5cf6',
    spread: { base: 0.5, bloom: 0.5, max: 3.5, move: 2.6, air: 3.5 },
    recoil: { pitch: 0.95, ramp: 0.1, recover: 2.8 }, moveMul: 0.94,
    desc: '副武器 · 沙鹰重击两枪身体一枪头'
  },
  ghs: {
    name: 'GHS 幽灵', type: '半自动手枪', caliber: '9mm · 消音半自动',
    dmg: 30, hs: 3.5, rpm: 240, mag: 12, reload: 1.8, auto: false, noAds: true,
    adsFov: 60, accent: '#6ea8ff', suppressed: true,
    spread: { base: 0.32, bloom: 0.28, max: 3.0, move: 2.2, air: 3.0 },
    recoil: { pitch: 0.5, ramp: 0.06, recover: 3.4 }, moveMul: 0.94,
    desc: '副武器 · 消音精准连点'
  },
  knife: {
    name: 'VCT 刃', type: '近战武器', caliber: '近战 · 左轻右重',
    dmg: 50, heavyDmg: 75, hs: 1.6, rpm: 100, mag: Infinity, reload: 0, auto: false,
    adsFov: 70, accent: '#ece8e1', melee: true, range: 2.3,
    lightCd: 0.4, heavyCd: 0.9, moveMul: 1.0,
    spread: { base: 0, bloom: 0, max: 0, move: 0, air: 0 },
    recoil: { pitch: 0, ramp: 0, recover: 6 },
    desc: '左键轻击 · 右键重击'
  }
};

export const PRIMARY_IDS = ['arx', 'phm', 'spc', 'op9'];
export const SECONDARY_IDS = ['shf', 'ghs'];

function seededPattern(seed, n) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) =>
    i < 6 ? (rnd() - 0.5) * 0.08 : (rnd() - 0.5) * 0.55 * Math.min(1, (i - 5) / 8));
}
const PATTERNS = { arx: seededPattern(42, 30), phm: seededPattern(77, 30), spc: seededPattern(13, 30), op9: [0], shf: seededPattern(99, 8), ghs: seededPattern(55, 12), knife: [0] };

export let infiniteAmmo = false;
export function setInfiniteAmmo(v) { infiniteAmmo = v; }

export function makeWeaponState(id) {
  return { id, ammo: WEAPONS[id].mag, reloadT: -1, reloadStage: 0, lastFire: -99, idx: 0, idle: 99 };
}

// 当前散布（度）
export function currentSpread(ws, ctx) {
  const w = WEAPONS[ws.id];
  const s = w.spread;
  let deg = s.base + Math.min(ws.idx, 14) * s.bloom;
  deg += ctx.speedRatio * s.move;
  if (ctx.airborne) deg += s.air;
  if (ctx.crouch) deg *= 0.62;
  if (ctx.ads) deg *= w.scope ? 0.015 : 0.45;
  return Math.min(deg, s.max + (ctx.ads ? 0 : 1.5));
}

// 尝试开火：返回 {spread, kickP, kickY} 或 null
export function tryFire(ws, now, ctx) {
  const w = WEAPONS[ws.id];
  if (ws.reloadT >= 0 || (!infiniteAmmo && ws.ammo <= 0)) return null;
  if (now - ws.lastFire < 60 / w.rpm) return null;
  if (!w.auto && ctx.held) return null;
  ws.lastFire = now;
  ws.idle = 0;
  if (!infiniteAmmo) ws.ammo--;
  const i = Math.min(ws.idx, PATTERNS[ws.id].length - 1);
  const kickP = w.recoil.pitch * (1 + Math.min(ws.idx, 12) * w.recoil.ramp) * (ctx.ads ? 0.65 : 1) * (ctx.crouch ? 0.8 : 1);
  const kickY = PATTERNS[ws.id][i] * (ctx.ads ? 0.6 : 1);
  ws.idx++;
  return { spread: currentSpread(ws, ctx), kickP, kickY };
}

// 每帧更新：换弹进度 / 散布恢复。返回事件数组
export function updateWeapon(ws, dt) {
  const w = WEAPONS[ws.id];
  const events = [];
  ws.idle += dt;
  if (ws.idle > 0.32) ws.idx = Math.max(0, ws.idx - dt * 26);
  if (ws.reloadT >= 0) {
    ws.reloadT += dt;
    const stage = Math.floor((ws.reloadT / w.reload) * 3);
    if (stage > ws.reloadStage && stage < 3) { ws.reloadStage = stage; events.push('reloadStage'); }
    if (ws.reloadT >= w.reload) {
      ws.reloadT = -1; ws.reloadStage = 0; ws.ammo = w.mag; ws.idx = 0;
      events.push('reloadDone');
    }
  }
  return events;
}

export function startReload(ws) {
  const w = WEAPONS[ws.id];
  if (infiniteAmmo || ws.reloadT >= 0 || ws.ammo === w.mag) return false;
  ws.reloadT = 0; ws.reloadStage = 0;
  return true;
}

export function cancelReload(ws) { ws.reloadT = -1; ws.reloadStage = 0; }

// ============ 视图模型 ============
const gunMats = {};
function gmat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!gunMats[key]) gunMats[key] = new THREE.MeshStandardMaterial({
    color, roughness: opts.rough ?? 0.45, metalness: opts.metal ?? 0.3,
    emissive: opts.emissive ?? '#000', emissiveIntensity: opts.ei ?? 1
  });
  return gunMats[key];
}

function part(group, mat, x, y, z, w, h, d, rx = 0) {
  const m = new THREE.Mesh(sharedBox, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  if (rx) m.rotation.x = rx;
  group.add(m);
  return m;
}

let flashTex = null;
function getFlashTex() {
  if (flashTex) return flashTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,240,1)');
  grad.addColorStop(0.35, 'rgba(255,190,90,0.85)');
  grad.addColorStop(1, 'rgba(255,120,40,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(255,230,170,0.9)';
  g.lineWidth = 2.5;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    g.beginPath();
    g.moveTo(32 + Math.cos(a) * 6, 32 + Math.sin(a) * 6);
    g.lineTo(32 + Math.cos(a) * 28, 32 + Math.sin(a) * 28);
    g.stroke();
  }
  flashTex = new THREE.CanvasTexture(c);
  return flashTex;
}

export function createViewModel(id) {
  const w = WEAPONS[id];
  const g = new THREE.Group();
  const body = gmat('#474d56', { emissive: '#161c24', ei: 0.6 });
  const dark = gmat('#32373e', { rough: 0.6, emissive: '#12171e', ei: 0.6 });
  const grip = gmat('#5a4c3b', { rough: 0.8, metal: 0.1 });
  const accent = gmat('#0a0a0a', { emissive: w.accent, ei: 2.2 });
  const metal = gmat('#98a0ab', { rough: 0.3, metal: 0.7 });
  let muzzleZ = -0.62;

  if (id === 'op9') {
    part(g, body, 0, 0, -0.1, 0.07, 0.11, 0.62);
    part(g, metal, 0, 0.012, -0.62, 0.042, 0.042, 0.55);
    part(g, dark, 0, -0.01, -0.92, 0.06, 0.06, 0.12);
    part(g, grip, 0, -0.11, 0.06, 0.05, 0.14, 0.07, 0.3);
    part(g, grip, 0, -0.04, 0.3, 0.06, 0.1, 0.24);
    part(g, dark, 0, 0.095, -0.12, 0.055, 0.075, 0.3);
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.26, 10), dark);
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.115, -0.12);
    g.add(scope);
    part(g, accent, 0, 0.055, -0.35, 0.072, 0.012, 0.1);
    muzzleZ = -0.98;
  } else if (id === 'shf') {
    // 沙漠之鹰：厚重方正的大套筒 + 宽枪管 + 大握把，区别于 USP
    part(g, metal, 0, 0.02, -0.12, 0.062, 0.078, 0.34);
    part(g, body, 0, 0.02, -0.32, 0.052, 0.062, 0.12);
    part(g, dark, 0, 0.02, -0.4, 0.044, 0.052, 0.04);
    part(g, body, 0, -0.04, -0.08, 0.056, 0.042, 0.26);
    part(g, dark, 0, 0.02, 0.03, 0.064, 0.078, 0.045);
    part(g, dark, 0, -0.075, -0.02, 0.014, 0.05, 0.085);
    part(g, dark, 0, -0.12, 0.08, 0.056, 0.16, 0.082, 0.32);
    part(g, dark, 0, 0.055, 0.07, 0.02, 0.032, 0.022);
    part(g, accent, 0, 0.058, -0.12, 0.064, 0.008, 0.2);
    part(g, dark, 0, 0.062, -0.3, 0.012, 0.02, 0.012);
    muzzleZ = -0.42;
  } else if (id === 'ghs') {
    // USP：紧凑聚合物方正套筒 + 消音器 + 战术导轨，区别于沙鹰
    part(g, body, 0, 0.015, -0.1, 0.05, 0.06, 0.28);
    part(g, dark, 0, 0.046, -0.1, 0.046, 0.012, 0.26);
    part(g, metal, 0, 0.01, -0.26, 0.026, 0.026, 0.06);
    const sup = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.18, 12), dark);
    sup.rotation.x = Math.PI / 2;
    sup.position.set(0, 0.01, -0.38);
    g.add(sup);
    part(g, body, 0, -0.035, -0.06, 0.048, 0.036, 0.22);
    part(g, dark, 0, -0.052, -0.14, 0.04, 0.012, 0.08);
    part(g, dark, 0, -0.062, -0.02, 0.012, 0.042, 0.07);
    part(g, dark, 0, -0.11, 0.06, 0.05, 0.14, 0.07, 0.3);
    part(g, accent, 0, 0.04, -0.1, 0.052, 0.008, 0.16);
    part(g, dark, 0, 0.056, -0.22, 0.01, 0.02, 0.012);
    part(g, dark, 0, 0.056, 0.02, 0.03, 0.02, 0.012);
    muzzleZ = -0.47;
  } else if (id === 'knife') {
    part(g, grip, 0, -0.015, 0.13, 0.042, 0.05, 0.17, 0.12);
    part(g, dark, 0, -0.015, 0.22, 0.046, 0.052, 0.04);
    part(g, metal, 0, 0.005, 0.02, 0.1, 0.028, 0.035);
    part(g, metal, 0, 0.012, -0.17, 0.024, 0.052, 0.34);
    part(g, metal, 0, 0.012, -0.36, 0.018, 0.036, 0.06);
    part(g, accent, 0, -0.016, -0.18, 0.026, 0.008, 0.36);
    muzzleZ = -0.4;
  } else if (id === 'arx') {
    // AK 风格：木质护木/枪托 + 弯曲弹匣 + 导气管 + 长枪管斜切制退器
    part(g, body, 0, 0, -0.05, 0.06, 0.09, 0.34);
    part(g, dark, 0, 0.05, -0.05, 0.05, 0.02, 0.3);
    part(g, metal, 0, 0.01, -0.5, 0.028, 0.028, 0.42);
    part(g, dark, 0, 0.045, -0.42, 0.022, 0.022, 0.3);
    part(g, dark, 0, 0.062, -0.66, 0.012, 0.05, 0.012);
    part(g, metal, 0, 0.01, -0.72, 0.036, 0.036, 0.07, 0.0);
    part(g, grip, 0, -0.012, -0.34, 0.056, 0.06, 0.2);
    part(g, grip, 0, -0.11, 0.06, 0.05, 0.14, 0.07, 0.3);
    part(g, body, 0, -0.12, -0.1, 0.045, 0.16, 0.085, 0.3);
    part(g, grip, 0, -0.02, 0.27, 0.05, 0.09, 0.22, -0.08);
    part(g, dark, 0, 0.056, -0.18, 0.04, 0.02, 0.03);
    part(g, accent, 0, 0.03, -0.05, 0.062, 0.01, 0.16);
    muzzleZ = -0.74;
  } else if (id === 'phm') {
    // M4 风格：平顶导轨 + 提把 + 直弹匣 + 伸缩枪托 + 消音器
    part(g, body, 0, 0, -0.05, 0.058, 0.085, 0.32);
    part(g, dark, 0, 0.05, -0.05, 0.04, 0.018, 0.34);
    part(g, dark, 0, 0.078, 0.02, 0.03, 0.04, 0.08);
    part(g, dark, 0, 0.07, -0.4, 0.012, 0.045, 0.012);
    part(g, dark, 0, 0, -0.34, 0.05, 0.05, 0.22);
    part(g, metal, 0, 0.005, -0.5, 0.024, 0.024, 0.16);
    const sup = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.2, 12), dark);
    sup.rotation.x = Math.PI / 2;
    sup.position.set(0, 0.005, -0.62);
    g.add(sup);
    part(g, body, 0, -0.12, -0.08, 0.04, 0.15, 0.07, 0.12);
    part(g, dark, 0, -0.11, 0.06, 0.048, 0.13, 0.06, 0.3);
    part(g, metal, 0, 0.01, 0.16, 0.03, 0.03, 0.12);
    part(g, dark, 0, -0.01, 0.26, 0.045, 0.08, 0.18);
    part(g, accent, 0, 0.03, -0.05, 0.06, 0.01, 0.14);
    muzzleZ = -0.72;
  } else {
    // SPC 冲锋枪：紧凑机匣 + 短枪管
    const len = 0.34;
    part(g, body, 0, 0, -0.06, 0.065, 0.1, len);
    part(g, dark, 0, -0.005, -0.06 - len / 2 - 0.1, 0.05, 0.055, 0.22);
    part(g, metal, 0, 0.005, -0.06 - len / 2 - 0.28, 0.032, 0.032, 0.16);
    part(g, grip, 0, -0.1, 0.04, 0.05, 0.13, 0.07, 0.3);
    part(g, dark, 0, -0.09, -0.14, 0.045, 0.14, 0.06, -0.15);
    part(g, grip, 0, -0.03, 0.2, 0.055, 0.09, 0.2);
    part(g, dark, 0, 0.065, -0.02, 0.02, 0.035, 0.12);
    part(g, dark, 0, 0.065, -0.3, 0.012, 0.04, 0.015);
    part(g, accent, 0, 0.03, -0.18, 0.067, 0.012, 0.12);
    part(g, accent, 0, -0.045, 0.12, 0.057, 0.01, 0.05);
    muzzleZ = -0.06 - len / 2 - 0.36;
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.005, muzzleZ);
  g.add(muzzle);

  const flash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: getFlashTex(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
  }));
  flash.scale.set(0.22, 0.22, 1);
  flash.position.copy(muzzle.position);
  flash.visible = false;
  flash.renderOrder = 999;
  g.add(flash);

  // 枪口补光用 decay=0（距离窗衰减，无平方反比）：decay=2 时贴墙/掠射角下 1/d² 会无视强度
  // 算出极亮像素（钳制后仍达上限），经泛光 mip 链扩散成整屏色块——即“打墙糊屏”。
  // decay=0 在照射范围内均匀补光、边缘平滑淡出，既保留枪口火光质感又杜绝极亮热点。
  const flashLight = new THREE.PointLight(0xffc070, 0, 2.5, 0);
  flashLight.position.set(0, 0.005, muzzleZ + 0.3);
  g.add(flashLight);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; } });
  return { group: g, muzzle, flash, flashLight, id };
}