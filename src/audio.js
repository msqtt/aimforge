// 全程序化 WebAudio 音效引擎 —— 无外部音频资源
let ctx = null;
let master = null;
let noiseBuf = null;
let muted = false;
let volume = 0.8;
let ambientNodes = null;

function ensure() {
  if (ctx) return true;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    master.connect(comp).connect(ctx.destination);
    master.gain.value = muted ? 0 : volume;
    const len = ctx.sampleRate * 1.2;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return true;
  } catch { return false; }
}

export function unlockAudio() {
  if (ensure() && ctx.state === 'suspended') ctx.resume();
}

export function setMuted(m) {
  muted = m;
  if (master) master.gain.setTargetAtTime(m ? 0 : volume, ctx.currentTime, 0.02);
}
export function isMuted() { return muted; }
export function setVolume(v) {
  volume = v;
  if (master && !muted) master.gain.setTargetAtTime(v, ctx.currentTime, 0.02);
}

function env(node, t, peak, a, d) {
  node.gain.setValueAtTime(0.0001, t);
  node.gain.linearRampToValueAtTime(peak, t + a);
  node.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}

function noise(t, dur, filterType, freq, q, peak, out) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.playbackRate.value = 0.9 + Math.random() * 0.2;
  const f = ctx.createBiquadFilter();
  f.type = filterType; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  env(g, t, peak, 0.002, dur);
  src.connect(f).connect(g).connect(out || master);
  src.start(t); src.stop(t + dur + 0.1);
}

function tone(t, freq, dur, type, peak, out, slideTo) {
  const o = ctx.createOscillator();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  const g = ctx.createGain();
  env(g, t, peak, 0.004, dur);
  o.connect(g).connect(out || master);
  o.start(t); o.stop(t + dur + 0.1);
}

// 距离/方位衰减（简化立体声定位）
function spatial(pos, listener) {
  if (!pos || !listener) return { gain: 1, pan: 0 };
  const dx = pos.x - listener.x, dy = pos.y - listener.y, dz = pos.z - listener.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const gain = Math.min(1, 3.2 / (1 + dist * 0.28));
  const rx = Math.cos(listener.yaw), rz = -Math.sin(listener.yaw);
  const pan = dist > 0.5 ? Math.max(-1, Math.min(1, (dx * rx + dz * rz) / dist)) : 0;
  return { gain, pan };
}

function out(pan) {
  if (!ctx.createStereoPanner) return master;
  const p = ctx.createStereoPanner();
  p.pan.value = pan;
  p.connect(master);
  return p;
}

// 立体声展宽：单声道源分成左右两路（右路微延迟），形成有宽度的立体声像，
// 用于玩家自身枪械/换弹/身体等近场声，避免全部挤在正中间发干。
function wideOut(width = 0.5) {
  if (!ctx.createStereoPanner) return master;
  const bus = ctx.createGain();
  const l = ctx.createStereoPanner(); l.pan.value = -width;
  const r = ctx.createStereoPanner(); r.pan.value = width;
  const d = ctx.createDelay(0.05); d.delayTime.value = 0.007;
  bus.connect(l).connect(master);
  bus.connect(d).connect(r).connect(master);
  return bus;
}

const SHOT_PROFILE = {
  arx: { body: 130, crack: 2600, dur: 0.13, peak: 0.5 },
  phm: { body: 150, crack: 1800, dur: 0.1, peak: 0.4 },
  op9: { body: 70, crack: 3400, dur: 0.3, peak: 0.72 },
  shf: { body: 100, crack: 3000, dur: 0.2, peak: 0.6 },
  ghs: { body: 165, crack: 1500, dur: 0.08, peak: 0.3 },
  spc: { body: 190, crack: 2200, dur: 0.07, peak: 0.32 }
};

export function playShot(weapon, pos, listener) {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const p = SHOT_PROFILE[weapon] || SHOT_PROFILE.arx;
  const s = spatial(pos, listener);
  const o = pos ? out(s.pan) : wideOut(0.55);
  const g = s.gain;
  noise(t, p.dur, 'bandpass', p.crack, 0.7, p.peak * g, o);
  noise(t, p.dur * 1.6, 'lowpass', 500, 0.5, p.peak * 0.7 * g, o);
  tone(t, p.body, p.dur * 1.4, 'triangle', p.peak * 0.8 * g, o, p.body * 0.45);
  tone(t, 2400, 0.02, 'square', 0.06 * g, o);
}

// 栓动步枪（OP-9 长弓）拉机柄循环声，时长与开火间隔一致，闭锁咔哒落在 CD 结束处
export function playBolt(dur = 1.5) {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.45);
  const at = f => t + dur * f;
  noise(at(0.07), 0.04, 'bandpass', 2200, 3, 0.22, o);
  tone(at(0.07), 900, 0.03, 'square', 0.08, o);
  noise(at(0.20), dur * 0.18, 'bandpass', 1400, 1.2, 0.2, o);
  tone(at(0.45), 1750, 0.09, 'sine', 0.16, o, 1200);
  noise(at(0.62), dur * 0.14, 'lowpass', 600, 0.8, 0.22, o);
  tone(at(0.66), 180, 0.07, 'triangle', 0.16, o, 90);
  noise(at(0.93), 0.04, 'bandpass', 2600, 3, 0.24, o);
  tone(at(0.93), 1100, 0.03, 'square', 0.09, o);
}

export function playHit(head) {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.25);
  if (head) { tone(t, 1180, 0.09, 'sine', 0.3, o, 1760); tone(t + 0.02, 2360, 0.07, 'sine', 0.12, o); }
  else tone(t, 860, 0.05, 'square', 0.14, o);
}

export function playKill(head) {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.3);
  tone(t, 523, 0.08, 'sine', 0.22, o);
  tone(t + 0.07, 784, 0.1, 'sine', 0.22, o);
  if (head) tone(t + 0.14, 1568, 0.14, 'sine', 0.18, o);
}

export function playHurt() {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.4);
  tone(t, 90, 0.16, 'triangle', 0.4, o, 45);
  noise(t, 0.1, 'lowpass', 300, 0.6, 0.25, o);
}

export function playDeath() {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.45);
  tone(t, 220, 0.5, 'sawtooth', 0.16, o, 40);
  noise(t, 0.4, 'lowpass', 700, 0.4, 0.2, o);
}

export function playReload(stage, weapon) {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.4);
  const base = weapon === 'op9' ? 700 : 1300;
  if (stage === 0) { noise(t, 0.05, 'bandpass', base, 2, 0.2, o); tone(t, base * 0.5, 0.04, 'square', 0.08, o); }
  if (stage === 1) { noise(t, 0.06, 'bandpass', base * 0.7, 2, 0.24, o); }
  if (stage === 2) { noise(t, 0.04, 'bandpass', base * 1.4, 2, 0.26, o); tone(t, base, 0.05, 'square', 0.1, o); }
}

let _foot = 0;
export function playFootstep(vol = 1, crouch = false) {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  _foot = 1 - _foot;
  const o = out(_foot ? 0.32 : -0.32); // 左右脚交替，形成立体声步伐
  noise(t, 0.06, 'lowpass', crouch ? 300 : 460 + Math.random() * 140, 0.8, 0.32 * vol, o);
  tone(t, crouch ? 70 : 82 + Math.random() * 12, 0.07, 'triangle', 0.16 * vol, o, 48);
}

// 敌人脚步声：带距离/方位衰减，便于听声辨位
export function playStepAt(pos, listener, vol = 1, crouch = false) {
  if (!ensure() || muted || !pos || !listener || crouch) return;
  const dist = Math.hypot(pos.x - listener.x, pos.z - listener.z);
  if (dist > 26) return;
  const g = Math.min(1, 3.0 / (1 + dist * 0.32)) * vol;
  if (g < 0.02) return;
  const t = ctx.currentTime;
  const o = out(spatial(pos, listener).pan);
  noise(t, 0.055, 'lowpass', crouch ? 280 : 420 + Math.random() * 120, 0.8, 0.34 * g, o);
  tone(t, crouch ? 66 : 78 + Math.random() * 12, 0.07, 'triangle', 0.18 * g, o, 46);
}

export function playJump() {
  if (!ensure() || muted) return;
  noise(ctx.currentTime, 0.07, 'lowpass', 500, 0.7, 0.1, wideOut(0.3));
}
export function playLand(hard) {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.35);
  noise(t, 0.08, 'lowpass', 320, 0.6, hard ? 0.24 : 0.13, o);
  tone(t, 70, 0.08, 'sine', hard ? 0.2 : 0.1, o);
}

export function playSwitch() {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.4);
  noise(t, 0.04, 'bandpass', 1600, 2, 0.14, o);
  noise(t + 0.06, 0.03, 'bandpass', 2200, 2, 0.1, o);
}

// 近战挥刀：破空嗖声 + 命中闷响
export function playSwing(hit) {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.5);
  noise(t, 0.12, 'bandpass', 1800, 1.2, 0.2, o);
  tone(t, 320, 0.1, 'sawtooth', 0.1, o, 120);
  if (hit) { noise(t + 0.03, 0.08, 'lowpass', 500, 0.7, 0.3, o); tone(t + 0.03, 140, 0.09, 'triangle', 0.24, o, 70); }
}

export function playUI(kind = 'click') {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.2);
  if (kind === 'hover') tone(t, 1900, 0.025, 'sine', 0.035, o);
  else if (kind === 'confirm') { tone(t, 660, 0.06, 'sine', 0.12, o); tone(t + 0.06, 990, 0.08, 'sine', 0.12, o); }
  else tone(t, 1300, 0.035, 'sine', 0.09, o);
}

export function playStreak(n) {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.3);
  const notes = [523, 659, 784, 1046, 1318];
  for (let i = 0; i < Math.min(n, 5); i++) tone(t + i * 0.07, notes[i], 0.12, 'sine', 0.16, o);
}

export function playRespawn() {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.3);
  tone(t, 330, 0.1, 'sine', 0.14, o, 660);
  tone(t + 0.08, 990, 0.12, 'sine', 0.1, o);
}

export function playPickup() {
  if (!ensure() || muted) return;
  const t = ctx.currentTime;
  const o = wideOut(0.3);
  tone(t, 740, 0.09, 'sine', 0.13, o);
  tone(t + 0.07, 1180, 0.13, 'sine', 0.12, o);
}

export function startAmbient(mapId) {
  stopAmbient();
  if (!ensure() || muted) return;
  const g = ctx.createGain();
  g.gain.value = 0;
  g.connect(master);
  g.gain.setTargetAtTime(mapId === 'polar' ? 0.05 : 0.035, ctx.currentTime, 1.5);
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf; src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = mapId === 'polar' ? 380 : mapId === 'sand' ? 240 : 190;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.13;
  const lfoG = ctx.createGain();
  lfoG.gain.value = mapId === 'polar' ? 160 : 70;
  lfo.connect(lfoG).connect(f.frequency);
  src.connect(f).connect(g);
  src.start(); lfo.start();
  if (mapId === 'neon') {
    const hum = ctx.createOscillator();
    hum.type = 'sawtooth'; hum.frequency.value = 58;
    const hg = ctx.createGain(); hg.gain.value = 0.012;
    const hf = ctx.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 200;
    hum.connect(hf).connect(hg).connect(g);
    hum.start();
    ambientNodes = { src, lfo, hum, g };
  } else {
    ambientNodes = { src, lfo, g };
  }
}

export function stopAmbient() {
  if (!ambientNodes || !ctx) return;
  const { src, lfo, hum, g } = ambientNodes;
  g.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
  setTimeout(() => { try { src.stop(); lfo.stop(); hum && hum.stop(); } catch { /* already stopped */ } }, 900);
  ambientNodes = null;
}