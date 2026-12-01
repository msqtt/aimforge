import * as THREE from 'three/webgpu';
import { world, sharedBox } from './world.js';

export const PACK_HEAL = 40;
const PACK_LIFE = 20;
const PICKUP_R = 1.45;
const MAX_PACKS = 14;

const packs = [];
let bodyMat = null, crossMat = null, glowMat = null;

function mats() {
  if (bodyMat) return;
  bodyMat = new THREE.MeshStandardMaterial({ color: '#0f2a1d', emissive: '#3ddc84', emissiveIntensity: 1.5, roughness: 0.45, metalness: 0.1 });
  crossMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#eafff2', emissiveIntensity: 2.2, roughness: 0.4 });
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(61,220,132,0.85)');
  grad.addColorStop(1, 'rgba(61,220,132,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  glowMat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
}

function makeMesh() {
  mats();
  const grp = new THREE.Group();
  const body = new THREE.Mesh(sharedBox, bodyMat);
  body.scale.set(0.36, 0.26, 0.36);
  grp.add(body);
  const ch = new THREE.Mesh(sharedBox, crossMat);
  ch.scale.set(0.26, 0.03, 0.085); ch.position.y = 0.145; grp.add(ch);
  const cv = new THREE.Mesh(sharedBox, crossMat);
  cv.scale.set(0.085, 0.03, 0.26); cv.position.y = 0.145; grp.add(cv);
  const glow = new THREE.Sprite(glowMat);
  glow.scale.set(1.2, 1.2, 1); glow.position.y = 0.05; grp.add(glow);
  grp.traverse(o => { o.castShadow = false; o.receiveShadow = false; });
  return grp;
}

export function spawnPack(id, x, z) {
  if (packs.length >= MAX_PACKS) { const old = packs.shift(); world.scene.remove(old.mesh); }
  const mesh = makeMesh();
  mesh.position.set(x, 0.32, z);
  world.scene.add(mesh);
  packs.push({ id, mesh, x, z, life: PACK_LIFE, phase: Math.random() * 6.28 });
}

export function removePack(id) {
  const i = packs.findIndex(p => p.id === id);
  if (i >= 0) { world.scene.remove(packs[i].mesh); packs.splice(i, 1); }
}

export function clearPacks() {
  for (const p of packs) world.scene.remove(p.mesh);
  packs.length = 0;
}

export function updatePacks(dt, now) {
  for (let i = packs.length - 1; i >= 0; i--) {
    const p = packs[i];
    p.life -= dt;
    p.mesh.rotation.y += dt * 1.5;
    p.mesh.position.y = 0.32 + Math.sin(now * 2.2 + p.phase) * 0.09;
    p.mesh.visible = !(p.life < 3 && Math.floor(p.life * 6) % 2 === 0);
    if (p.life <= 0) { world.scene.remove(p.mesh); packs.splice(i, 1); }
  }
}

export function pickPack(pos) {
  for (let i = 0; i < packs.length; i++) {
    const p = packs[i];
    if (Math.hypot(pos.x - p.x, pos.z - p.z) < PICKUP_R) {
      world.scene.remove(p.mesh);
      return packs.splice(i, 1)[0];
    }
  }
  return null;
}

export function packCount() { return packs.length; }