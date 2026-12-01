import * as THREE from 'three/webgpu';
import { world, sharedBox } from './world.js';

const tracers = [];
const sparks = [];
const flashes = [];
const MAX_TRACERS = 48;
const MAX_SPARKS = 160;

const tracerMat = new THREE.MeshBasicMaterial({ color: '#ffd9a0', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
const tracerMatEnemy = new THREE.MeshBasicMaterial({ color: '#f5a524', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
const sparkMat = new THREE.MeshBasicMaterial({ color: '#ffcf80', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
const sparkMatBlood = new THREE.MeshBasicMaterial({ color: '#ff7a45', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });

let flashTex = null;
function impactTex() {
  if (flashTex) return flashTex;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255,240,200,1)');
  grad.addColorStop(1, 'rgba(255,150,60,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  flashTex = new THREE.CanvasTexture(c);
  return flashTex;
}

export function initEffects() {
  for (let i = 0; i < MAX_TRACERS; i++) {
    const m = new THREE.Mesh(sharedBox, tracerMat);
    m.visible = false;
    m.frustumCulled = false;
    world.scene.add(m);
    tracers.push({ mesh: m, life: 0, a: new THREE.Vector3(), b: new THREE.Vector3() });
  }
  for (let i = 0; i < MAX_SPARKS; i++) {
    const m = new THREE.Mesh(sharedBox, sparkMat);
    m.visible = false;
    m.frustumCulled = false;
    world.scene.add(m);
    sparks.push({ mesh: m, life: 0, base: 0.03, vel: new THREE.Vector3() });
  }
  for (let i = 0; i < 16; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: impactTex(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.visible = false;
    s.renderOrder = 500;
    world.scene.add(s);
    flashes.push({ sprite: s, life: 0, base: 0.3 });
  }
}

const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _to = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _ab = new THREE.Vector3();

// 特效表面贴近/越过相机近裁面时会投影成糊满屏幕的色块。
// 用「表面距离」（中心距 - 半径）判定，尺寸越大剔除越早，避免大特效贴脸糊屏。
const SAFE = 0.3;
function tooClose(point, radius = 0) {
  _to.subVectors(point, world.camera.position);
  const d = _to.length();
  if (d - radius < SAFE) return true;
  world.camera.getWorldDirection(_fwd);
  return _to.dot(_fwd) < 0;
}

// 线段（曳光）到相机的最近距离
function segDist(cam, a, b) {
  _ab.subVectors(b, a);
  const len2 = _ab.lengthSq();
  const t = len2 > 0 ? Math.max(0, Math.min(1, _to.subVectors(cam, a).dot(_ab) / len2)) : 0;
  _to.subVectors(cam, a).addScaledVector(_ab, -t);
  return _to.length();
}

// 任何叠加混合特效贴近相机时都会投影成糊满屏幕的色块（命中点随机、相机移动，故偶发）。
// 按距离把特效的世界尺寸钳制到「投影不超过屏幕高度的 10%」，从根本上杜绝贴脸糊屏。
const MAX_SCREEN_FRAC = 0.10;
function projCap(dist) {
  return MAX_SCREEN_FRAC * 2 * dist * Math.tan(world.camera.fov * Math.PI / 360);
}

export function spawnTracer(from, to, enemy = false, thick = 0.02) {
  const cam = world.camera.position;
  _dir.subVectors(to, from);
  if (_dir.length() < 0.1) return;
  _dir.normalize();
  // 玩家枪口起点贴近相机：把曳光起点推到相机正前方 0.9m，使其成为一条始终远离相机、
  // 永不越过近裁面的细线——既避免贴脸糊屏，又保证曳光可见（而非整条被剔除）。
  _to.subVectors(from, cam);
  if (_to.length() < 1.0) {
    from = _a.copy(cam).addScaledVector(_dir, 0.9);
    _dir.subVectors(to, from);
    if (_dir.length() < 0.25) return; // 命中点太近，不画曳光
  }
  // 整条线段若仍贴近近裁面（极端贴脸打墙）则剔除，杜绝糊屏色块
  if (segDist(cam, from, to) - thick * 0.5 < SAFE) return;
  const t = tracers.find(x => x.life <= 0) || tracers[0];
  t.a.copy(from); t.b.copy(to);
  _mid.addVectors(from, to).multiplyScalar(0.5);
  t.mesh.position.copy(_mid);
  // 用真实段长设置缩放：_dir 在上方可能被归一化（长度=1），不能直接拿来当长度
  const len = _dir.subVectors(to, from).length();
  t.mesh.scale.set(thick, thick, len);
  t.mesh.lookAt(to);
  t.mesh.updateMatrixWorld(true);
  t.mesh.material = enemy ? tracerMatEnemy : tracerMat;
  t.mesh.visible = true;
  t.life = 0.06;
}

export function spawnSparks(point, count, color = 'wall', spreadVec) {
  if (tooClose(point, 0.05)) return;
  for (let i = 0; i < count; i++) {
    const s = sparks.find(x => x.life <= 0);
    if (!s) break;
    s.mesh.position.copy(point);
    s.mesh.material = color === 'blood' ? sparkMatBlood : sparkMat;
    const sc = 0.02 + Math.random() * 0.03;
    s.base = sc;
    s.mesh.scale.set(sc, sc, sc);
    s.vel.set((Math.random() - 0.5) * 4, Math.random() * 3.5, (Math.random() - 0.5) * 4);
    if (spreadVec) s.vel.addScaledVector(spreadVec, 2);
    s.mesh.visible = true;
    s.life = 0.25 + Math.random() * 0.2;
  }
}

export function spawnImpactFlash(point, scale = 0.3) {
  if (tooClose(point, scale * 0.5)) return;
  const f = flashes.find(x => x.life <= 0);
  if (!f) return;
  f.sprite.position.copy(point);
  f.base = scale;
  f.sprite.scale.set(scale, scale, 1);
  f.sprite.visible = true;
  f.life = 0.08;
}

export function deathBurst(point, color) {
  spawnSparks(point, 16, 'blood');
  spawnImpactFlash(point, 0.8);
}

export function updateEffects(dt) {
  updateDust(dt);
  const cam = world.camera.position;
  world.camera.getWorldDirection(_fwd);
  for (const t of tracers) {
    if (t.life > 0) {
      t.life -= dt;
      _to.subVectors(t.mesh.position, cam);
      let cull = t.life <= 0 || _to.dot(_fwd) < 0;
      if (!cull) {
        const half = t.mesh.scale.z / 2;
        _a.set(0, 0, -half).applyMatrix4(t.mesh.matrixWorld);
        _b.set(0, 0, half).applyMatrix4(t.mesh.matrixWorld);
        cull = segDist(cam, _a, _b) - t.mesh.scale.x / 2 < SAFE;
      }
      if (cull) t.mesh.visible = false;
    }
  }
  for (const s of sparks) {
    if (s.life > 0) {
      s.life -= dt;
      s.vel.y -= 12 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      _to.subVectors(s.mesh.position, cam);
      const d = _to.length();
      const cs = Math.min(s.base, projCap(d));
      s.mesh.scale.set(cs, cs, cs);
      if (s.life <= 0 || d - cs < 0.4 || _to.dot(_fwd) < 0) { s.mesh.visible = false; s.life = 0; continue; }
      s.mesh.material.opacity = Math.min(1, s.life * 4);
    }
  }
  for (const f of flashes) {
    if (f.life > 0) {
      f.life -= dt;
      _to.subVectors(f.sprite.position, cam);
      const d = _to.length();
      const s = Math.min(f.base, projCap(d));
      f.sprite.scale.set(s, s, 1);
      if (f.life <= 0 || d - s * 0.5 < SAFE || _to.dot(_fwd) < 0) f.sprite.visible = false;
    }
  }
}

export function clearEffects() {
  for (const t of tracers) { t.life = 0; t.mesh.visible = false; }
  for (const s of sparks) { s.life = 0; s.mesh.visible = false; }
  for (const f of flashes) { f.life = 0; f.sprite.visible = false; }
}

export function tracerInfo() {
  return tracers.filter(t => t.life > 0 && t.mesh.visible).map(t => ({
    a: t.a.toArray(), b: t.b.toArray(), life: +t.life.toFixed(3),
    thick: t.mesh.scale.x, len: t.mesh.scale.z, enemy: t.mesh.material === tracerMatEnemy
  }));
}

// 漂浮尘埃 —— 场景空气感
let dust = null;
const DUST_N = 150;
export function initDust() {
  const pos = new Float32Array(DUST_N * 3);
  for (let i = 0; i < DUST_N; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 40;
    pos[i * 3 + 1] = Math.random() * 6;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 40;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color: '#ffd9a0', size: 0.055, transparent: true, opacity: 0.38,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true
  });
  dust = new THREE.Points(geo, mat);
  dust.frustumCulled = false;
  world.scene.add(dust);
}

export function setDustColor(c) { if (dust) dust.material.color.set(c); }

export function updateDust(dt) {
  if (!dust) return;
  const arr = dust.geometry.attributes.position.array;
  const t = performance.now() / 1000;
  const cp = world.camera.position;
  for (let i = 0; i < DUST_N; i++) {
    arr[i * 3 + 1] += dt * 0.14;
    arr[i * 3] += Math.sin(t * 0.4 + i * 1.7) * dt * 0.06;
    if (arr[i * 3 + 1] > 6.5) arr[i * 3 + 1] = 0;
    // 尘粒贴近相机会投影成糊屏大色块：把进入 1.2m 内的尘粒重新撒到远处
    const dx = arr[i * 3] - cp.x, dy = arr[i * 3 + 1] - cp.y, dz = arr[i * 3 + 2] - cp.z;
    if (dx * dx + dy * dy + dz * dz < 1.44) {
      arr[i * 3] = cp.x + (Math.random() - 0.5) * 40;
      arr[i * 3 + 1] = Math.random() * 6;
      arr[i * 3 + 2] = cp.z + (Math.random() - 0.5) * 40;
    }
  }
  dust.geometry.attributes.position.needsUpdate = true;
}