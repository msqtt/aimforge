import { settings } from './settings.js';

export const keys = Object.create(null);
export const mouse = { dx: 0, dy: 0, left: false, right: false, leftEdge: false, rightEdge: false, wheel: 0 };

export function down(action) { return !!keys[settings.binds[action]]; }

// 滚轮跳跃：滚轮是离散事件，用短脉冲模拟一次按键，保证固定步长模拟恰好消费一次
const wheelTimers = Object.create(null);
function wheelPulse(code) {
  keys[code] = true;
  clearTimeout(wheelTimers[code]);
  wheelTimers[code] = setTimeout(() => { keys[code] = false; }, 120);
}

let locked = false;
let onLockChange = null;
const canvas = () => document.getElementById('gl');

export function initInput(lockCb) {
  onLockChange = lockCb;

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    keys[e.code] = true;
    if (locked && Object.values(settings.binds).includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.left = mouse.right = false; });

  document.addEventListener('mousemove', (e) => {
    if (!locked) return;
    mouse.dx += e.movementX;
    mouse.dy += e.movementY;
  });
  document.addEventListener('mousedown', (e) => {
    if (!locked) return;
    if (e.button === 0) { mouse.left = true; mouse.leftEdge = true; }
    if (e.button === 2) { mouse.right = true; mouse.rightEdge = true; }
  });
  document.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouse.left = false;
    if (e.button === 2) mouse.right = false;
  });
  document.addEventListener('wheel', (e) => {
    if (!locked) return;
    mouse.wheel += Math.sign(e.deltaY);
    const jb = settings.binds.jump;
    if (jb === 'WheelUp' || jb === 'WheelDown') {
      e.preventDefault();
      if (jb === 'WheelUp' && e.deltaY < 0) wheelPulse('WheelUp');
      else if (jb === 'WheelDown' && e.deltaY > 0) wheelPulse('WheelDown');
    }
  }, { passive: false });
  document.addEventListener('contextmenu', (e) => { if (locked) e.preventDefault(); });

  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === canvas();
    if (!locked) { mouse.left = mouse.right = false; }
    onLockChange && onLockChange(locked);
  });
}

export function requestLock() {
  const c = canvas();
  if (document.pointerLockElement === c) return;
  const fallback = () => { try { const p2 = c.requestPointerLock(); if (p2 && p2.catch) p2.catch(() => {}); } catch { /* noop */ } };
  try {
    const p = c.requestPointerLock({ unadjustedMovement: true });
    if (p && p.catch) p.catch(fallback);
  } catch { fallback(); }
}

export function exitLock() {
  if (document.pointerLockElement) document.exitPointerLock();
}

export function isLocked() { return locked; }