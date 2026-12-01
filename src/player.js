import * as THREE from 'three/webgpu';
import { world } from './world.js';
import { settings } from './settings.js';
import { mouse, down } from './input.js';
import { moveEntity } from './physics.js';
import { WEAPONS, makeWeaponState, createViewModel, tryFire, updateWeapon, startReload, cancelReload, currentSpread } from './weapons.js';
import * as audio from './audio.js';

const DEG = Math.PI / 180;
const _flashV = new THREE.Vector3();

export const INVULN_TIME = 2.5;

export const player = {
  pos: new THREE.Vector3(), vel: new THREE.Vector3(),
  yaw: 0, pitch: 0, recoilP: 0, recoilY: 0,
  hp: 100, alive: true, invulnT: 0,
  crouchT: 0, grounded: true, wasGrounded: true, fallSpeed: 0,
  height: 1.8, eye: 1.62,
  slots: [], slot: 0,
  adsT: 0,
  vm: null, vmKick: 0, vmKickV: 0, swayX: 0, swayY: 0,
  bobPhase: 0, stepDist: 0, stepMoving: false, landDip: 0, switchT: 0, flashT: 0,
  inspectT: 0, swingT: 0, swingHeavy: false,
  kills: 0, deaths: 0, headshots: 0, shots: 0, hits: 0, streak: 0,
  speedRatio: 0, events: []
};

export function resetPlayer(spawn, primaryId, secondaryId = 'shf', yaw = 0) {
  player.pos.set(spawn[0], 0, spawn[1]);
  player.vel.set(0, 0, 0);
  player.yaw = yaw; player.pitch = 0;
  player.recoilP = player.recoilY = 0;
  player.hp = 100; player.alive = true;
  player.invulnT = INVULN_TIME;
  player.crouchT = 0; player.grounded = true;
  player.slots = [makeWeaponState(primaryId), makeWeaponState(secondaryId), makeWeaponState('knife')];
  player.slot = 0;
  player.adsT = 0; player.landDip = 0; player.switchT = 0;
  player.inspectT = 0; player.swingT = 0; player.swingHeavy = false;
  player.vmKick = player.vmKickV = 0;
  attachViewModel();
}

export function attachViewModel() {
  if (player.vm) world.camera.remove(player.vm.group);
  player.vm = createViewModel(player.slots[player.slot].id);
  player.vm.group.scale.setScalar(0.85);
  world.camera.add(player.vm.group);
}

export function currentWeapon() { return player.slots[player.slot]; }

// 靶场即时换枪：保留当前槽位，按新选择重建武器状态并切换视图模型
export function applyLoadout(primaryId, secondaryId) {
  const slot = player.slot;
  player.slots = [makeWeaponState(primaryId), makeWeaponState(secondaryId), makeWeaponState('knife')];
  player.slot = slot;
  player.adsT = 0; player.switchT = 1; player.inspectT = 0; player.swingT = 0; player.swingHeavy = false;
  attachViewModel();
}

export function switchSlot(n) {
  if (n === player.slot || !player.slots[n]) return;
  cancelReload(currentWeapon());
  player.slot = n;
  player.switchT = 1;
  player.adsT = 0;
  player.inspectT = 0; player.swingT = 0; player.swingHeavy = false;
  attachViewModel();
  audio.playSwitch();
}

export function playerSpreadCtx() {
  return {
    speedRatio: player.speedRatio,
    airborne: !player.grounded,
    crouch: player.crouchT > 0.5,
    ads: player.adsT > 0.6
  };
}

export function updatePlayer(dt, now, colliders) {
  const ev = player.events;
  ev.length = 0;
  if (!player.alive) {
    player.vel.set(0, 0, 0);
    mouse.dx = mouse.dy = 0;
    mouse.leftEdge = mouse.rightEdge = false;
    return ev;
  }

  const ws = currentWeapon();
  const w = WEAPONS[ws.id];

  // ---- 蹲伏 / 瞄准 ----
  const wantCrouch = down('crouch');
  player.crouchT += ((wantCrouch ? 1 : 0) - player.crouchT) * Math.min(1, dt * 11);
  player.height = 1.8 - 0.55 * player.crouchT;
  player.eye = 1.62 - 0.57 * player.crouchT;
  const cycleDur = 60 / w.rpm;
  const cycling = !w.auto && w.scope && (now - ws.lastFire) < cycleDur;
  const wantAds = mouse.right && ws.reloadT < 0 && !cycling && !w.melee && !w.noAds;
  player.adsT += ((wantAds ? 1 : 0) - player.adsT) * Math.min(1, dt * 11);

  // ---- 移动 ----
  let fx = 0, fz = 0;
  if (down('forward')) fz -= 1;
  if (down('back')) fz += 1;
  if (down('left')) fx -= 1;
  if (down('right')) fx += 1;
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  // yaw=0 朝 -Z：前进(-sin,-cos)，右向(cos,-sin)
  let wx = fx * cos + fz * sin;
  let wz = fz * cos - fx * sin;
  const wl = Math.hypot(wx, wz);
  if (wl > 0) { wx /= wl; wz /= wl; }

  const walk = down('walk');
  // 移速随武器变化：刀最快、副武器次之、主武器最慢（参考 Valorant 持枪移速）
  const moveMul = w.moveMul || 1;
  const maxSpeed = (player.crouchT > 0.5 ? 2.5 : walk ? 2.85 : 5.6) * moveMul;
  const hSpeed = Math.hypot(player.vel.x, player.vel.z);

  if (player.grounded) {
    if (wl > 0) {
      const dot = player.vel.x * wx + player.vel.z * wz;
      const accel = dot < -0.5 ? 160 : 70; // 反向急停
      player.vel.x += wx * accel * dt;
      player.vel.z += wz * accel * dt;
      const hs = Math.hypot(player.vel.x, player.vel.z);
      if (hs > maxSpeed) {
        const k = Math.max(maxSpeed / hs, 1 - 12 * dt);
        player.vel.x *= k; player.vel.z *= k;
      }
    } else {
      const f = Math.max(0, 1 - 11 * dt);
      player.vel.x *= f; player.vel.z *= f;
      if (Math.hypot(player.vel.x, player.vel.z) < 0.05) { player.vel.x = 0; player.vel.z = 0; }
    }
    if (down('jump')) {
      player.vel.y = 5.4;
      player.grounded = false;
      audio.playJump();
    }
  } else if (wl > 0) {
    player.vel.x += wx * 13 * dt;
    player.vel.z += wz * 13 * dt;
    const hs = Math.hypot(player.vel.x, player.vel.z);
    if (hs > maxSpeed) { player.vel.x *= maxSpeed / hs; player.vel.z *= maxSpeed / hs; }
  }

  player.vel.y -= 15 * dt;
  player.fallSpeed = -player.vel.y;
  player.wasGrounded = player.grounded;
  const res = moveEntity(player.pos, player.vel, dt, 0.35, player.height, colliders);
  player.grounded = res.grounded;

  if (!player.wasGrounded && player.grounded) {
    const hard = player.fallSpeed > 6.5;
    player.landDip = Math.min(1, player.fallSpeed / 11);
    audio.playLand(hard);
  }

  // 脚步声：静步/蹲伏完全无声；起步立即响一步，之后按距离续步
  player.speedRatio = Math.min(1.4, hSpeed / (5.6 * moveMul));
  const quiet = walk || player.crouchT > 0.5;
  const moving = player.grounded && hSpeed > 0.5 && !quiet;
  if (moving) {
    if (!player.stepMoving) player.stepDist = 2.7;
    player.stepDist += hSpeed * dt;
    if (player.stepDist > 2.7) {
      player.stepDist = 0;
      audio.playFootstep(1, false);
    }
  } else player.stepDist = 0;
  player.stepMoving = moving;

  // ---- 武器 ----
  for (const e of updateWeapon(ws, dt)) {
    if (e === 'reloadStage') audio.playReload(1, ws.id);
    if (e === 'reloadDone') audio.playReload(2, ws.id);
  }
  if (down('reload') && startReload(ws)) { player.inspectT = 0; audio.playReload(0, ws.id); }
  if (down('slot1')) switchSlot(0);
  if (down('slot2')) switchSlot(1);
  if (down('slot3')) switchSlot(2);
  if (down('inspect') && ws.reloadT < 0 && player.inspectT <= 0) player.inspectT = 1;

  const ctx = playerSpreadCtx();
  const aimP = player.pitch + player.recoilP;
  const aimY = player.yaw + player.recoilY;
  if (w.melee) {
    // 刀：左键轻击（快）、右键重击（慢而重），各自独立冷却
    const heavy = mouse.rightEdge;
    const light = mouse.leftEdge;
    if ((light || heavy) && ws.reloadT < 0 && now - ws.lastFire >= (heavy ? w.heavyCd : w.lightCd)) {
      ws.lastFire = now; ws.idle = 0;
      player.inspectT = 0;
      player.swingT = 1; player.swingHeavy = heavy;
      player.vmKickV += heavy ? 5.5 : 3;
      audio.playSwing(false);
      ev.push({ type: 'melee', weapon: ws.id, aimP, aimY, mode: heavy ? 'heavy' : 'light' });
    }
  } else {
    const wantFire = w.auto ? mouse.left : mouse.leftEdge;
    if (wantFire) {
      const shot = tryFire(ws, now, { ...ctx, held: !mouse.leftEdge });
      if (shot) {
        player.inspectT = 0;
        player.recoilP += shot.kickP * DEG;
        player.recoilY += shot.kickY * DEG;
        player.vmKickV += 7;
        player.flashT = 0.045;
        player.shots++;
        audio.playShot(ws.id);
        if (ws.id === 'op9') audio.playBolt(cycleDur);
        ev.push({ type: 'shot', weapon: ws.id, spread: shot.spread, aimP, aimY });
        if (ws.ammo === 0 && startReload(ws)) audio.playReload(0, ws.id);
      } else if (ws.ammo === 0 && ws.reloadT < 0 && mouse.leftEdge) {
        if (startReload(ws)) audio.playReload(0, ws.id);
      }
    }
  }
  mouse.leftEdge = mouse.rightEdge = false;

  // ---- 相机 ----
  const targetFov = player.adsT > 0.01 ? THREE.MathUtils.lerp(settings.fov, w.adsFov, player.adsT) : settings.fov;
  if (Math.abs(world.camera.fov - targetFov) > 0.02) {
    world.camera.fov += (targetFov - world.camera.fov) * Math.min(1, dt * 13);
    world.camera.updateProjectionMatrix();
  }
  player.bobPhase += hSpeed * dt * 1.7;
  const bobY = player.grounded ? Math.sin(player.bobPhase * 2) * 0.013 * player.speedRatio : 0;
  const bobX = player.grounded ? Math.cos(player.bobPhase) * 0.009 * player.speedRatio : 0;

  // ---- 视图模型动画 ----
  player.vmKickV -= player.vmKick * 110 * dt;
  player.vmKickV *= Math.max(0, 1 - 13 * dt);
  player.vmKick += player.vmKickV * dt;
  player.swayX = THREE.MathUtils.clamp(player.swayX - mouse.dx * 0.00012, -0.03, 0.03);
  player.swayY = THREE.MathUtils.clamp(player.swayY - mouse.dy * 0.00012, -0.03, 0.03);
  player.swayX *= Math.max(0, 1 - 8 * dt);
  player.swayY *= Math.max(0, 1 - 8 * dt);
  player.switchT = Math.max(0, player.switchT - dt * 4);
  player.swingT = Math.max(0, player.swingT - dt * (player.swingHeavy ? 3.4 : 6));
  player.inspectT = Math.max(0, player.inspectT - dt * 0.85);
  player.flashT -= dt;

  const vm = player.vm;
  const ads = player.adsT;
  const reloadDip = ws.reloadT >= 0 ? Math.sin(Math.min(1, ws.reloadT / WEAPONS[ws.id].reload) * Math.PI) : 0;
  const cycleFrac = (now - ws.lastFire) / cycleDur;
  const boltDip = (!w.auto && w.scope && cycleFrac >= 0 && cycleFrac < 1) ? Math.sin(cycleFrac * Math.PI) * 0.7 : 0;
  const dip = reloadDip + boltDip;
  const swingArc = Math.sin((1 - player.swingT) * Math.PI) * (player.swingHeavy ? 1.5 : 1);
  const inspArc = Math.sin(Math.min(1, (1 - player.inspectT) * 1.25) * Math.PI);
  const baseX = THREE.MathUtils.lerp(0.26, 0.0, ads);
  const baseY = THREE.MathUtils.lerp(-0.235, -0.152, ads);
  const baseZ = THREE.MathUtils.lerp(-0.46, -0.34, ads);
  vm.group.position.set(
    baseX + player.swayX + bobX * 0.6 - swingArc * 0.12 + inspArc * 0.04,
    baseY + player.swayY + bobY * 0.7 - dip * 0.14 - player.switchT * 0.22 + player.vmKick * 0.018 + inspArc * 0.05 - swingArc * 0.04,
    baseZ + player.vmKick * 0.055 + swingArc * 0.1
  );
  vm.group.rotation.set(
    player.vmKick * 0.1 + dip * 0.55 + player.switchT * 0.7 - player.swayY * 1.4 - swingArc * 1.1 + inspArc * 0.3,
    -player.swayX * 1.6 + inspArc * 0.85,
    player.swayX * 0.8 + swingArc * 0.6 + inspArc * 0.25
  );
  vm.group.visible = !(w.scope && ads > 0.55);
  vm.flash.visible = player.flashT > 0;
  // 枪口焰是 depthTest:false 公告板：按距离钳制投影尺寸，杜绝贴脸时糊满屏幕
  if (vm.flash.visible) {
    vm.flash.getWorldPosition(_flashV);
    const fd = _flashV.distanceTo(world.camera.position);
    if (fd < 0.45) vm.flash.visible = false;
    else { const fs = Math.min(0.22, fd * 0.13); vm.flash.scale.set(fs, fs, 1); }
  }
  vm.flash.material.rotation = Math.random() * Math.PI;
  vm.flashLight.intensity = player.flashT > 0 ? 1.3 : 0;

  return ev;
}

export function damagePlayer(dmg, fromPos) {
  if (!player.alive || player.invulnT > 0) return;
  player.hp -= dmg;
  player.streak = 0;
  audio.playHurt();
  player.events.push({ type: 'hurt', from: fromPos, dmg });
  if (player.hp <= 0) {
    player.hp = 0;
    player.alive = false;
    player.deaths++;
    audio.playDeath();
    player.events.push({ type: 'died' });
  }
}

export function spreadPx() {
  const ws = currentWeapon();
  const deg = currentSpread(ws, playerSpreadCtx());
  const h = innerHeight;
  return Math.tan(deg * DEG) * (h / 2) / Math.tan(world.camera.fov * DEG / 2);
}

// 视角与相机按渲染帧率更新（而非固定 60Hz 仿真），快速甩枪不卡顿；
// 位置在前后两个仿真状态间插值，高帧率下移动也平滑。
const _viewPos = new THREE.Vector3();
export function updateView(dt, alpha = 1, prevPos = null) {
  const ws = currentWeapon();
  const w = WEAPONS[ws.id];
  const adsSens = 1 - player.adsT * 0.35;
  const sens = settings.sens * 0.0022 * adsSens;
  player.yaw -= mouse.dx * sens;
  player.pitch -= mouse.dy * sens;
  player.pitch = Math.max(-1.55, Math.min(1.55, player.pitch));
  mouse.dx = mouse.dy = 0;

  if (ws.idle > 0.3) {
    const rec = Math.min(1, w.recoil.recover * dt);
    player.recoilP -= player.recoilP * rec;
    player.recoilY -= player.recoilY * rec;
  }

  player.landDip = Math.max(0, player.landDip - dt * 4.5);
  const bobY = player.grounded ? Math.sin(player.bobPhase * 2) * 0.013 * player.speedRatio : 0;
  const bobX = player.grounded ? Math.cos(player.bobPhase) * 0.009 * player.speedRatio : 0;
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  if (prevPos) _viewPos.lerpVectors(prevPos, player.pos, alpha);
  else _viewPos.copy(player.pos);
  world.camera.position.set(
    _viewPos.x + bobX * cos,
    _viewPos.y + player.eye + bobY - player.landDip * 0.13,
    _viewPos.z - bobX * sin
  );
  const fx = (down('right') ? 1 : 0) - (down('left') ? 1 : 0);
  const roll = -fx * 0.006 * player.speedRatio;
  world.camera.rotation.set(player.pitch + player.recoilP, player.yaw + player.recoilY, roll, 'YXZ');
}