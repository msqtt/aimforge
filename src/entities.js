import * as THREE from 'three/webgpu';
import { sharedBox, makeBlobShadow } from './world.js';

const matCache = new Map();
function hmat(color, emissive, ei = 1) {
  const key = color + '|' + (emissive || '');
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshStandardMaterial({
      color, roughness: 0.7, metalness: 0.15,
      emissive: emissive || '#000000', emissiveIntensity: ei
    }));
  }
  return matCache.get(key);
}

// 敌人高光：反向外壳（BackSide）描边，共享材质以便实时改色 / 开关
const hlMat = new THREE.MeshStandardMaterial({
  color: '#000000', emissive: '#f5a524', emissiveIntensity: 2.6,
  side: THREE.BackSide, roughness: 1, metalness: 0
});
export function setEnemyHighlight(color, on) {
  hlMat.emissive.set(color);
  hlMat.visible = !!on;
}

// 敌人头顶名牌 / 血条开关
const tagRegistry = new Set();
let tagsOn = true;
export function setEnemyTags(on) {
  tagsOn = !!on;
  for (const s of tagRegistry) s.visible = tagsOn;
}

function hull(part) {
  const m = new THREE.Mesh(sharedBox, hlMat);
  m.userData.base = { x: part.scale.x, y: part.scale.y, z: part.scale.z };
  m.scale.set(
    (part.scale.x + 0.05) / part.scale.x,
    (part.scale.y + 0.05) / part.scale.y,
    (part.scale.z + 0.05) / part.scale.z
  );
  m.castShadow = false;
  m.receiveShadow = false;
  part.add(m);
  return m;
}

// 近距淡出：敌人贴近镜头时收掉描边外壳，避免 BackSide 高光糊满屏幕
export function proximityFade(dist) {
  return Math.max(0, Math.min(1, (dist - 1.3) / 1.9));
}

function p(group, mat, x, y, z, w, h, d) {
  const m = new THREE.Mesh(sharedBox, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = false;
  m.receiveShadow = false;
  group.add(m);
  return m;
}

function makeTag(name, color) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 80;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 2;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
  sprite.scale.set(1.7, 0.53, 1);
  sprite.position.y = 2.16;
  sprite.renderOrder = 900;

  function draw(hp, dead) {
    g.clearRect(0, 0, 256, 80);
    g.font = '700 30px Rajdhani, Noto Sans SC, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = 'rgba(16,48,60,0.6)';
    const w = Math.min(240, g.measureText(name).width + 36);
    g.fillRect(128 - w / 2, 6, w, 40);
    g.fillStyle = dead ? '#8b978f' : color;
    g.fillText(name, 128, 36);
    g.fillStyle = 'rgba(236,232,225,0.18)';
    g.fillRect(68, 54, 120, 7);
    g.fillStyle = hp > 50 ? '#16b981' : hp > 25 ? '#f5a524' : '#d97706';
    g.fillRect(68, 54, 120 * Math.max(0, hp) / 100, 7);
    tex.needsUpdate = true;
  }
  draw(100, false);
  return { sprite, draw };
}

export function createHumanoid(name, color, accent) {
  const group = new THREE.Group();
  const body = hmat(color);
  const dark = hmat('#22262b');
  const skin = hmat('#c9a184');
  const glow = hmat('#0a0a0a', accent, 2.4);

  const legL = p(group, dark, -0.12, 0.4, 0, 0.17, 0.8, 0.17);
  const legR = p(group, dark, 0.12, 0.4, 0, 0.17, 0.8, 0.17);
  const torso = p(group, body, 0, 1.1, 0, 0.48, 0.64, 0.28);
  p(group, glow, 0, 1.28, -0.145, 0.3, 0.06, 0.012);
  p(group, dark, 0, 0.82, 0, 0.44, 0.14, 0.26);
  const head = p(group, skin, 0, 1.58, 0, 0.26, 0.28, 0.26);
  p(group, dark, 0, 1.66, 0, 0.28, 0.1, 0.28);
  p(group, glow, 0, 1.58, -0.135, 0.2, 0.05, 0.012);

  const armL = p(group, body, -0.31, 1.16, -0.1, 0.13, 0.44, 0.13);
  armL.rotation.x = -1.1;
  const armR = p(group, body, 0.31, 1.16, -0.1, 0.13, 0.44, 0.13);
  armR.rotation.x = -1.1;
  const gun = p(group, dark, 0.16, 1.18, -0.42, 0.07, 0.1, 0.55);
  p(group, glow, 0.16, 1.22, -0.62, 0.072, 0.02, 0.08);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0.16, 1.2, -0.72);
  group.add(muzzle);

  const tag = makeTag(name, color);
  tag.sprite.visible = tagsOn;
  tagRegistry.add(tag.sprite);
  group.add(tag.sprite);
  const blob = makeBlobShadow();
  group.add(blob);

  const outlines = [torso, head, legL, legR, armL, armR].map(hull);

  return {
    group, head, torso, legL, legR, armL, armR, gun, muzzle, tag, blob, outlines,
    walkPhase: 0,
    setOutline(visible, fade = 1) {
      const f = fade < 0 ? 0 : fade > 1 ? 1 : fade;
      const vis = visible && f > 0.04;
      for (const o of outlines) {
        o.visible = vis;
        if (vis) {
          const b = o.userData.base;
          o.scale.set((b.x + 0.05 * f) / b.x, (b.y + 0.05 * f) / b.y, (b.z + 0.05 * f) / b.z);
        }
      }
    },
    setOutlineVisible(v) { this.setOutline(v, 1); },
    release() { tagRegistry.delete(tag.sprite); },
    animate(dt, speed, yaw, pitch, dead) {
      if (dead) return;
      this.walkPhase += speed * dt * 2.4;
      const sw = Math.sin(this.walkPhase) * Math.min(0.7, speed * 0.13);
      legL.rotation.x = sw;
      legR.rotation.x = -sw;
      legL.position.z = Math.sin(this.walkPhase) * 0.06;
      legR.position.z = -Math.sin(this.walkPhase) * 0.06;
      group.rotation.y = yaw;
      gun.rotation.x = pitch * 0.6;
      armL.rotation.x = -1.1 + pitch * 0.4;
      armR.rotation.x = -1.1 + pitch * 0.4;
      blob.position.y = 0.02;
    }
  };
}

export function setTagHP(model, hp, dead) {
  model.tag.draw(hp, dead);
}

// 名牌是 depthTest:false 的公告板，实体贴近镜头时会投影成糊满屏幕的色块。
// 按距离收掉过近的名牌，并把角宽度钳制在约 28° 以内，保证任何距离都不糊屏。
const _tagV = new THREE.Vector3();
export function updateTag(model, camPos, dead) {
  const s = model.tag.sprite;
  if (!tagsOn || dead) { s.visible = false; return; }
  model.group.getWorldPosition(_tagV);
  _tagV.y += 2.16;
  const d = _tagV.distanceTo(camPos);
  if (d < 1.6) { s.visible = false; return; }
  s.visible = true;
  const w = Math.min(1.7, d * 0.5);
  s.scale.set(w, w * 0.312, 1);
}

// 命中判定：头球 + 身体柱
export function hitTest(entity, origin, dir) {
  const px = entity.pos.x, py = entity.pos.y, pz = entity.pos.z;
  const crouch = entity.crouch ? 0.62 : 1;
  // 头
  const hx = px, hy = py + 1.58 * crouch, hz = pz;
  const lx = hx - origin.x, ly = hy - origin.y, lz = hz - origin.z;
  const tca = lx * dir.x + ly * dir.y + lz * dir.z;
  let headT = Infinity;
  if (tca > 0) {
    const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
    const r = 0.24;
    if (d2 <= r * r) headT = tca - Math.sqrt(r * r - d2);
  }
  // 身体（轴对齐盒）
  const r = 0.32, h = 1.42 * crouch;
  const box = { x0: px - r, y0: py, z0: pz - r, x1: px + r, y1: py + h, z1: pz + r };
  let tmin = 0, tmax = Infinity;
  const o = [origin.x, origin.y, origin.z], d = [dir.x, dir.y, dir.z];
  const lo = [box.x0, box.y0, box.z0], hi = [box.x1, box.y1, box.z1];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-8) {
      if (o[i] < lo[i] || o[i] > hi[i]) { tmin = Infinity; break; }
    } else {
      let t1 = (lo[i] - o[i]) / d[i], t2 = (hi[i] - o[i]) / d[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) { tmin = Infinity; break; }
    }
  }
  const bodyT = tmin;
  if (headT < bodyT) return { t: headT, head: true };
  if (bodyT < Infinity) return { t: bodyT, head: false };
  return null;
}