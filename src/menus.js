import { settings, saveSettings, resetSettings, stats, CH_COLORS, ENEMY_COLORS, trainHistory, bestTrainScore, clearTrainHistory } from './settings.js';
import { MAP_META, MAP_IDS, buildMap } from './maps.js';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS } from './weapons.js';
import { DRILLS, DRILL_BY_ID, refreshTargetSizes } from './training.js';
import { world, setQuality } from './world.js';
import { setEnemyHighlight, setEnemyTags } from './entities.js';
import * as audio from './audio.js';

const $ = (id) => document.getElementById(id);
let api = null;
let mode = 'solo';

const SCREENS = ['mainmenu', 'netmenu', 'endscreen'];
const MODALS = ['settings', 'pause', 'help', 'loadout', 'train-history'];

export function showMenu(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
}
export function setModal(id, v) {
  $(id).classList.toggle('hidden', !v);
  if (id === 'pause' && v) {
    const r = $('btn-restart');
    if (r) r.classList.toggle('hidden', !(api && api.inMatchTrain && api.inMatchTrain()));
  }
}
export function anyModalOpen() { return MODALS.some(m => !$(m).classList.contains('hidden')); }

export function initMenus(callbacks) {
  api = callbacks;

  // 模式切换
  document.querySelectorAll('.mode-card').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-card').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      mode = btn.dataset.mode;
      $('solo-opts').classList.toggle('hidden', mode !== 'solo');
      $('online-opts').classList.toggle('hidden', mode !== 'online');
      $('train-opts').classList.toggle('hidden', mode !== 'train');
      $('start-label').textContent = mode === 'solo' ? '进入战场' : mode === 'train' ? '开始训练' : '进入联机大厅';
      if (mode === 'train') updateTrainBest();
      buildMapCards();
      api.onMapPreview(mode === 'train' ? 'range' : settings.map);
      audio.playUI();
    });
  });

  // 难度 / 数量
  bindSeg('seg-diff', v => { settings.difficulty = +v; saveSettings(); });
  $('bot-minus').addEventListener('click', () => { settings.botCount = Math.max(1, settings.botCount - 1); $('bot-count').textContent = settings.botCount; saveSettings(); audio.playUI(); });
  $('bot-plus').addEventListener('click', () => { settings.botCount = Math.min(7, settings.botCount + 1); $('bot-count').textContent = settings.botCount; saveSettings(); audio.playUI(); });

  buildMapCards();
  buildWeaponList();
  buildLoadout();
  buildSwatches();
  buildEnemySwatches();
  buildDrillCards();
  bindSeg('seg-train-dur', v => { settings.trainDur = +v; saveSettings(); });

  $('btn-train-history').addEventListener('click', () => { renderHistory(); setModal('train-history', true); audio.playUI(); });
  $('btn-history-close').addEventListener('click', () => setModal('train-history', false));
  $('btn-history-clear').addEventListener('click', () => { clearTrainHistory(); renderHistory(); buildDrillCards(); updateTrainBest(); audio.playUI(); });
  $('train-history').addEventListener('click', e => { if (e.target === $('train-history') || e.target.classList.contains('menu-scrim')) setModal('train-history', false); });

  $('btn-start').addEventListener('click', () => { audio.playUI('confirm'); api.onStart(mode); });
  $('btn-settings').addEventListener('click', () => { syncSettingsUI(); setModal('settings', true); audio.playUI(); });
  $('btn-settings-close').addEventListener('click', () => closeSettings());
  $('btn-help').addEventListener('click', () => { setModal('help', true); audio.playUI(); });
  $('btn-help-close').addEventListener('click', () => setModal('help', false));

  // 设置
  bindSens();
  bindRange('set-fov', 'v-fov', v => { settings.fov = v; }, v => v);
  bindRange('set-vol', 'v-vol', v => { settings.vol = v / 100; audio.setVolume(v / 100); }, v => v + '%');
  bindSeg('seg-quality', v => { settings.quality = v; setQuality(v); saveSettings(); });
  bindSeg('seg-dot', v => { settings.chDot = v === '1'; applyCrosshair(); saveSettings(); });
  bindSeg('seg-chstyle', v => { settings.chStyle = v; applyCrosshair(); saveSettings(); });
  bindSeg('seg-outline', v => { settings.chOutline = v === '1'; applyCrosshair(); saveSettings(); });
  bindRange('set-chlen', 'v-chlen', v => { settings.chLen = v; applyCrosshair(); }, v => v);
  bindRange('set-chthick', 'v-chthick', v => { settings.chThick = v; applyCrosshair(); }, v => v);
  bindRange('set-chgap', 'v-chgap', v => { settings.chGap = v; applyCrosshair(); }, v => v);
  bindRange('set-chopacity', 'v-chopacity', v => { settings.chOpacity = v / 100; applyCrosshair(); }, v => v + '%');
  bindSeg('seg-enemyglow', v => { settings.enemyGlow = v === '1'; applyEnemy(); saveSettings(); });
  bindSeg('seg-enemytags', v => { settings.enemyTags = v === '1'; applyEnemy(); saveSettings(); });
  bindRange('set-targetsize', 'v-targetsize', v => { settings.targetSize = v / 100; refreshTargetSizes(); }, v => v + '%');
  $('btn-reset-settings').addEventListener('click', () => {
    resetSettings(); syncSettingsUI(); setQuality(settings.quality); applyCrosshair(); applyEnemy(); refreshTargetSizes();
    audio.setVolume(settings.vol); buildBindGrid(); buildEnemySwatches(); syncKeyHints(); audio.playUI();
  });

  // 暂停
  $('btn-resume').addEventListener('click', () => api.onResume());
  $('btn-restart').addEventListener('click', () => { audio.playUI(); api.onRestartTrain(); });
  $('btn-pause-settings').addEventListener('click', () => { setModal('pause', false); syncSettingsUI(); setModal('settings', true); audio.playUI(); });
  $('btn-quit').addEventListener('click', () => api.onQuitMatch());

  // 结算
  $('btn-again').addEventListener('click', () => api.onAgain());
  $('btn-end-menu').addEventListener('click', () => api.onEndMenu());

  // 联机
  $('btn-net-back').addEventListener('click', () => { api.onLeaveRoom(); showMenu('mainmenu'); audio.playUI(); });
  $('btn-create').addEventListener('click', () => { settings.name = $('net-name').value.trim() || settings.name; saveSettings(); api.onCreateRoom(settings.name); });
  $('btn-join').addEventListener('click', () => { settings.name = $('net-name').value.trim() || settings.name; saveSettings(); api.onJoinRoom($('join-code').value.trim().toUpperCase(), settings.name); });
  $('join-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btn-join').click(); });
  $('btn-leave').addEventListener('click', () => api.onLeaveRoom());
  $('btn-room-start').addEventListener('click', () => api.onRoomStart());

  // 声音
  $('btn-sound').addEventListener('click', () => {
    audio.unlockAudio();
    const m = !audio.isMuted();
    audio.setMuted(m);
    $('ico-sound-on').classList.toggle('hidden', m);
    $('ico-sound-off').classList.toggle('hidden', !m);
    if (!m) audio.playUI();
  });

  // 点击遮罩关闭模态
  $('settings').addEventListener('click', e => { if (e.target === $('settings') || e.target.classList.contains('menu-scrim')) closeSettings(); });
  $('help').addEventListener('click', e => { if (e.target === $('help') || e.target.classList.contains('menu-scrim')) setModal('help', false); });
  $('btn-loadout-close').addEventListener('click', () => { audio.playUI(); if (api && api.onLoadoutClose) api.onLoadoutClose(); });
  $('loadout').addEventListener('click', e => { if (e.target === $('loadout') || e.target.classList.contains('menu-scrim')) { if (api && api.onLoadoutClose) api.onLoadoutClose(); } });

  // 按键重绑定：捕获阶段拦截，避免触发游戏输入
  window.addEventListener('keydown', (e) => {
    if (!listening) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.code === 'Escape') { stopListen(); return; }
    const dup = BIND_META.find(([a]) => a !== listening && settings.binds[a] === e.code);
    const action = listening;
    if (dup) {
      stopListen();
      $('bind-hint').textContent = `「${keyLabel(e.code)}」已绑定到「${dup[1]}」，请换一个键`;
      $('bind-hint').className = 'hint err';
      return;
    }
    settings.binds[action] = e.code;
    saveSettings();
    stopListen();
    syncKeyHints();
    audio.playUI('confirm');
  }, true);

  // 滚轮绑定（仅跳跃）：捕获阶段拦截滚轮事件
  window.addEventListener('wheel', (e) => {
    if (!listening) return;
    e.preventDefault();
    e.stopPropagation();
    const action = listening;
    if (action !== 'jump') {
      stopListen();
      $('bind-hint').textContent = '滚轮只能绑定到「跳跃」';
      $('bind-hint').className = 'hint err';
      return;
    }
    const code = e.deltaY < 0 ? 'WheelUp' : 'WheelDown';
    const dup = BIND_META.find(([a]) => a !== action && settings.binds[a] === code);
    if (dup) {
      stopListen();
      $('bind-hint').textContent = `「${keyLabel(code)}」已绑定到「${dup[1]}」，请换一个键`;
      $('bind-hint').className = 'hint err';
      return;
    }
    settings.binds[action] = code;
    saveSettings();
    stopListen();
    syncKeyHints();
    audio.playUI('confirm');
  }, { capture: true, passive: false });

  // 全屏切换
  const fsButtons = [$('btn-fullscreen'), $('btn-fullscreen-pause')].filter(Boolean);
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      const el = document.documentElement;
      if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  };
  const syncFullscreen = () => {
    const on = !!document.fullscreenElement;
    for (const b of fsButtons) {
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.title = on ? '退出全屏' : '进入全屏';
    }
    const p = $('btn-fullscreen-pause');
    if (p) p.textContent = on ? '退出全屏' : '进入全屏';
    const hud = $('btn-fullscreen');
    if (hud) {
      $('ico-fs-enter').classList.toggle('hidden', on);
      $('ico-fs-exit').classList.toggle('hidden', !on);
    }
  };
  fsButtons.forEach(b => b.addEventListener('click', () => { toggleFullscreen(); audio.playUI(); }));
  document.addEventListener('fullscreenchange', syncFullscreen);
  syncFullscreen();

  // 主菜单头部为右上角常驻栏（声音/帧率/全屏）动态预留空间，避免遮挡按钮
  const tr = $('topright');
  const reserveTopright = () => document.documentElement.style.setProperty('--tr-w', tr.offsetWidth + 'px');
  if (tr && window.ResizeObserver) new ResizeObserver(reserveTopright).observe(tr);
  reserveTopright();

  buildBindGrid();
  syncKeyHints();
  syncSettingsUI();
  applyCrosshair();
  applyEnemy();
  updateStatsStrip();
  $('player-name').value = settings.name;
  $('net-name').value = settings.name;
  $('bot-count').textContent = settings.botCount;
}

export function enterFullscreen() {
  if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen().catch(() => {});
  }
}
export function exitFullscreen() {
  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

export function closeSettings() {
  stopListen();
  if ($('settings').classList.contains('hidden')) return;
  setModal('settings', false);
  if (api && api.inMatchPaused && api.inMatchPaused()) setModal('pause', true);
}

function bindSeg(id, cb) {
  const seg = $(id);
  seg.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      seg.querySelectorAll('button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      cb(btn.dataset.v);
      audio.playUI();
    });
  });
}

function bindRange(id, labelId, cb, fmt) {
  const r = $(id);
  r.addEventListener('input', () => {
    const v = +r.value;
    $(labelId).textContent = fmt(v);
    cb(v);
    saveSettings();
  });
}

// 灵敏度：滑条 + 数字输入双向联动（设置面板与暂停面板共用），范围 0.05–10
function syncSensUI() {
  const v = settings.sens;
  $('set-sens').value = v; $('set-sens2').value = v;
  $('set-sens-num').value = +v.toFixed(2); $('set-sens2-num').value = +v.toFixed(2);
  $('v-sens').textContent = v.toFixed(2); $('v-sens2').textContent = v.toFixed(2);
}
function applySens(v, skipId) {
  v = Math.min(10, Math.max(0.05, isFinite(v) ? v : 0.35));
  settings.sens = v; saveSettings();
  $('set-sens').value = v; $('set-sens2').value = v;
  $('v-sens').textContent = v.toFixed(2); $('v-sens2').textContent = v.toFixed(2);
  if (skipId !== 'set-sens-num') $('set-sens-num').value = +v.toFixed(2);
  if (skipId !== 'set-sens2-num') $('set-sens2-num').value = +v.toFixed(2);
}
function bindSens() {
  for (const id of ['set-sens', 'set-sens2']) $(id).addEventListener('input', () => applySens(+$(id).value));
  for (const id of ['set-sens-num', 'set-sens2-num']) {
    $(id).addEventListener('input', () => { if ($(id).value !== '') applySens(+$(id).value, id); });
    $(id).addEventListener('change', () => applySens(+$(id).value));
  }
}

function buildMapCards() {
  const wrap = $('map-cards');
  wrap.innerHTML = '';
  const train = mode === 'train';
  const ids = train ? ['range'] : MAP_IDS;
  const activeId = train ? 'range' : settings.map;
  for (const id of ids) {
    const meta = MAP_META[id];
    const data = buildMap(id);
    const btn = document.createElement('button');
    btn.className = 'map-card' + (activeId === id ? ' active' : '');
    btn.dataset.map = id;
    const cv = document.createElement('canvas');
    cv.width = 320; cv.height = 200;
    cv.className = 'mc-bg';
    drawThumb(cv, data, meta);
    btn.appendChild(cv);
    btn.insertAdjacentHTML('beforeend', `<span class="mc-tag">${meta.en}</span><div class="mc-info"><b>${meta.name}</b><small>${meta.tag} — ${meta.desc}</small></div>`);
    btn.addEventListener('click', () => {
      if (id !== 'range') { settings.map = id; saveSettings(); }
      wrap.querySelectorAll('.map-card').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      $('map-preview-name').textContent = meta.name;
      audio.playUI();
      api.onMapPreview(id);
    });
    wrap.appendChild(btn);
  }
  $('map-preview-name').textContent = MAP_META[activeId].name;
}

function drawThumb(cv, data, meta) {
  const g = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const grad = g.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, meta.sky[0]);
  grad.addColorStop(1, meta.sky[1]);
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  g.fillStyle = meta.ground;
  g.globalAlpha = 0.9;
  g.fillRect(0, H * 0.42, W, H * 0.58);
  g.globalAlpha = 1;
  const k = (H * 0.52) / (data.half * 2);
  const ox = W / 2, oy = H * 0.42 + H * 0.26;
  for (const w of data.walls) {
    const x = ox + w.x * k * 1.6, y = oy + w.z * k;
    const bw = w.w * k * 1.6, bd = w.d * k;
    g.fillStyle = 'rgba(10,16,23,0.55)';
    g.fillRect(x - bw / 2, y - bd / 2 - w.h * k * 0.7, bw, bd + w.h * k * 0.7);
    g.fillStyle = meta.accent;
    g.globalAlpha = 0.5;
    g.fillRect(x - bw / 2, y - bd / 2 - w.h * k * 0.7, bw, 1.5);
    g.globalAlpha = 1;
  }
  g.fillStyle = meta.accent2;
  g.globalAlpha = 0.85;
  g.fillRect(0, H - 3, W, 3);
  g.globalAlpha = 1;
}

// ============ 练枪靶场 ============
function buildDrillCards() {
  const wrap = $('train-drills');
  wrap.innerHTML = '';
  for (const d of DRILLS) {
    const best = bestTrainScore(d.id);
    const btn = document.createElement('button');
    btn.className = 'drill-card' + (settings.drill === d.id ? ' active' : '');
    btn.dataset.drill = d.id;
    btn.innerHTML = `${d.icon}<div class="d-info"><b>${d.name}</b><small>${d.desc}</small></div><div class="d-best">${best > 0 ? best : '--'}<em>BEST</em></div>`;
    btn.addEventListener('click', () => {
      settings.drill = d.id; saveSettings();
      wrap.querySelectorAll('.drill-card').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      updateTrainBest();
      audio.playUI();
    });
    wrap.appendChild(btn);
  }
}

function updateTrainBest() {
  const best = bestTrainScore(settings.drill);
  $('train-best').textContent = best > 0 ? best : '--';
}

function fmtDate(ts) {
  const d = new Date(ts);
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function renderHistory() {
  const bestWrap = $('hist-best');
  const body = $('hist-body');
  if (!trainHistory.length) {
    bestWrap.innerHTML = '';
    body.innerHTML = '<div class="hist-empty">还没有训练记录 — 选择项目开始你的第一次训练</div>';
    return;
  }
  const byDrill = {};
  for (const r of trainHistory) byDrill[r.drill] = Math.max(byDrill[r.drill] || 0, r.score);
  const top = Object.entries(byDrill).sort((a, b) => b[1] - a[1]).slice(0, 3);
  bestWrap.innerHTML = top.map(([id, score]) =>
    `<div><small>${DRILL_BY_ID[id] ? DRILL_BY_ID[id].name : id} · 最佳</small><b>${score}</b></div>`
  ).join('');
  body.innerHTML = `<table class="hist-table"><thead><tr><th>项目</th><th>分数</th><th>命中</th><th>命中率</th><th>时长</th><th>时间</th></tr></thead><tbody>${
    trainHistory.map(r => `<tr class="${r.best ? 'h-new' : ''}"><td>${DRILL_BY_ID[r.drill] ? DRILL_BY_ID[r.drill].name : r.drill}${r.best ? ' ★' : ''}</td><td class="h-score">${r.score}</td><td>${r.hits}/${r.shots}</td><td>${Math.round(r.acc * 100)}%</td><td>${r.duration}s</td><td>${fmtDate(r.date)}</td></tr>`).join('')
  }</tbody></table>`;
}

function buildWeaponList() {
  const wrap = $('weapon-list');
  wrap.innerHTML = '';
  for (const id of PRIMARY_IDS) {
    const w = WEAPONS[id];
    const btn = document.createElement('button');
    btn.className = 'weapon-card' + (settings.weapon === id ? ' active' : '');
    btn.dataset.w = id;
    btn.innerHTML = `<b>${w.name}</b><span class="w-type">${w.type}</span>
      <span class="w-stats"><span>伤害 <i>${w.dmg}</i></span><span>射速 <i>${w.rpm}</i></span><span>弹匣 <i>${w.mag}</i></span><span>${w.desc}</span></span>`;
    btn.addEventListener('click', () => {
      settings.weapon = id; saveSettings();
      wrap.querySelectorAll('.weapon-card').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      audio.playUI();
    });
    wrap.appendChild(btn);
  }
}

// ============ 阵亡换枪窗口 ============
function buildLoadoutList(wrapId, ids, key) {
  const wrap = $(wrapId);
  wrap.innerHTML = '';
  for (const id of ids) {
    const w = WEAPONS[id];
    const btn = document.createElement('button');
    btn.className = 'weapon-card' + (settings[key] === id ? ' active' : '');
    btn.dataset.w = id;
    btn.innerHTML = `<b>${w.name}</b><span class="w-type">${w.type}</span>
      <span class="w-stats"><span>伤害 <i>${w.dmg}</i></span><span>射速 <i>${w.rpm}</i></span><span>弹匣 <i>${w.mag === Infinity ? '∞' : w.mag}</i></span><span>${w.desc}</span></span>`;
    btn.addEventListener('click', () => {
      settings[key] = id; saveSettings();
      wrap.querySelectorAll('.weapon-card').forEach(c => c.classList.toggle('active', c.dataset.w === id));
      syncLoadoutActive();
      audio.playUI();
      if (api && api.onLoadoutChanged) api.onLoadoutChanged();
    });
    wrap.appendChild(btn);
  }
}

function buildLoadout() {
  buildLoadoutList('lo-primary', PRIMARY_IDS, 'weapon');
  buildLoadoutList('lo-secondary', SECONDARY_IDS, 'secondary');
}

function syncLoadoutActive() {
  document.querySelectorAll('#lo-primary .weapon-card').forEach(c => c.classList.toggle('active', c.dataset.w === settings.weapon));
  document.querySelectorAll('#lo-secondary .weapon-card').forEach(c => c.classList.toggle('active', c.dataset.w === settings.secondary));
  document.querySelectorAll('#weapon-list .weapon-card').forEach(c => c.classList.toggle('active', c.dataset.w === settings.weapon));
}

export function openLoadout() { syncLoadoutActive(); setModal('loadout', true); }
export function closeLoadout() { setModal('loadout', false); }
export function isLoadoutOpen() { return !$('loadout').classList.contains('hidden'); }

function buildSwatches() {
  const wrap = $('ch-colors');
  wrap.innerHTML = '';
  for (const c of CH_COLORS) {
    const b = document.createElement('button');
    b.style.background = c;
    b.style.color = c;
    b.dataset.c = c;
    b.className = settings.chColor === c ? 'active' : '';
    b.addEventListener('click', () => {
      settings.chColor = c; saveSettings(); applyCrosshair();
      $('ch-custom').value = c;
      wrap.querySelectorAll('button').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      audio.playUI();
    });
    wrap.appendChild(b);
  }
  const custom = $('ch-custom');
  custom.value = settings.chColor;
  custom.addEventListener('input', () => {
    settings.chColor = custom.value; saveSettings(); applyCrosshair();
    wrap.querySelectorAll('button').forEach(x => x.classList.toggle('active', x.dataset.c === custom.value));
  });
}

export function applyCrosshair() {
  const s = settings;
  const root = document.documentElement.style;
  root.setProperty('--ch-color', s.chColor);
  root.setProperty('--ch-len', s.chLen + 'px');
  root.setProperty('--ch-th', s.chThick + 'px');
  root.setProperty('--ch-gap', s.chGap + 'px');
  root.setProperty('--ch-opacity', String(s.chOpacity));
  for (const id of ['crosshair', 'crosshair-preview']) {
    const el = $(id);
    if (!el) continue;
    el.classList.remove('ch-style-cross', 'ch-style-crossdot', 'ch-style-dot', 'ch-style-t', 'ch-style-circle', 'no-dot', 'ch-outline');
    el.classList.add('ch-style-' + s.chStyle);
    if (!s.chDot) el.classList.add('no-dot');
    if (s.chOutline) el.classList.add('ch-outline');
  }
  const pv = $('crosshair-preview');
  if (pv) pv.style.setProperty('--gap', s.chGap + 'px');
}

// ============ 敌人标识 ============
function applyEnemy() {
  setEnemyHighlight(settings.enemyColor, settings.enemyGlow);
  setEnemyTags(settings.enemyTags);
  document.documentElement.style.setProperty('--enemy-color', settings.enemyColor);
  const pv = $('enemy-preview');
  if (pv) {
    pv.classList.toggle('no-glow', !settings.enemyGlow);
    pv.classList.toggle('no-tags', !settings.enemyTags);
  }
}

function buildEnemySwatches() {
  const wrap = $('enemy-colors');
  if (!wrap) return;
  wrap.innerHTML = '';
  for (const c of ENEMY_COLORS) {
    const b = document.createElement('button');
    b.style.background = c;
    b.style.color = c;
    b.dataset.c = c;
    b.className = settings.enemyColor === c ? 'active' : '';
    b.addEventListener('click', () => {
      settings.enemyColor = c; saveSettings(); applyEnemy();
      $('enemy-custom').value = c;
      wrap.querySelectorAll('button').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      audio.playUI();
    });
    wrap.appendChild(b);
  }
  const custom = $('enemy-custom');
  custom.value = settings.enemyColor;
  custom.addEventListener('input', () => {
    settings.enemyColor = custom.value; saveSettings(); applyEnemy();
    wrap.querySelectorAll('button').forEach(x => x.classList.toggle('active', x.dataset.c === custom.value));
  });
}

// ============ 按键绑定 ============
const BIND_META = [
  ['forward', '前进'], ['back', '后退'], ['left', '左移'], ['right', '右移'],
  ['walk', '静步'], ['crouch', '蹲下'], ['jump', '跳跃'], ['reload', '换弹'],
  ['slot1', '主武器'], ['slot2', '副武器'], ['slot3', '近战刀'], ['inspect', '检视'],
  ['scoreboard', '记分板']
];
const KEY_NAMES = {
  Space: '空格', Tab: 'TAB', Enter: '回车', Backspace: '退格', CapsLock: 'CAPS',
  ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL',
  AltLeft: 'L-ALT', AltRight: 'R-ALT', Backquote: '`', Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→'
};
export function keyLabel(code) {
  if (!code) return '—';
  if (code === 'WheelUp') return '滚轮↑';
  if (code === 'WheelDown') return '滚轮↓';
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'NUM' + code.slice(6);
  return code;
}

let listening = null;

function buildBindGrid() {
  stopListen();
  const wrap = $('bind-grid');
  wrap.innerHTML = '';
  for (const [a, label] of BIND_META) {
    const row = document.createElement('div');
    row.className = 'bind-row';
    row.innerHTML = `<span>${label}</span>`;
    const btn = document.createElement('button');
    btn.className = 'bind-key';
    btn.dataset.a = a;
    btn.textContent = keyLabel(settings.binds[a]);
    btn.addEventListener('click', () => {
      if (listening === a) { stopListen(); return; }
      stopListen();
      listening = a;
      btn.classList.add('listening');
      btn.textContent = '按任意键…';
      $('bind-hint').textContent = a === 'jump' ? '按下新按键 / 滚动滚轮 · ESC 取消' : '按下新按键 · ESC 取消';
      $('bind-hint').className = 'hint';
      audio.playUI();
    });
    row.appendChild(btn);
    wrap.appendChild(row);
  }
}

function stopListen() {
  if (!listening) return;
  const btn = document.querySelector(`.bind-key[data-a="${listening}"]`);
  if (btn) { btn.classList.remove('listening'); btn.textContent = keyLabel(settings.binds[listening]); }
  listening = null;
  const hint = $('bind-hint');
  if (hint) { hint.textContent = '点击键位后按下新按键 · 自动保存'; hint.className = 'hint'; }
}

export function syncKeyHints() {
  const b = settings.binds;
  const move = [b.forward, b.left, b.back, b.right].map(keyLabel).join('');
  const set = (id, txt) => { const e = $(id); if (e) e.textContent = txt; };
  set('mk-move', move); set('mk-walk', keyLabel(b.walk)); set('mk-crouch', keyLabel(b.crouch));
  set('mk-jump', keyLabel(b.jump)); set('mk-reload', keyLabel(b.reload)); set('mk-score', keyLabel(b.scoreboard));
  set('hk-move', move); set('hk-walk', keyLabel(b.walk)); set('hk-crouch', keyLabel(b.crouch));
  set('hk-jump', keyLabel(b.jump)); set('hk-reload', keyLabel(b.reload));
  set('hk-slots', keyLabel(b.slot1) + ' / ' + keyLabel(b.slot2) + ' / ' + keyLabel(b.slot3)); set('hk-score', keyLabel(b.scoreboard));
  set('hk-inspect', keyLabel(b.inspect));
  set('sb-keys', keyLabel(b.scoreboard)); set('rh-key', keyLabel(b.reload));
}

export function syncSettingsUI() {
  syncSensUI();
  $('set-fov').value = settings.fov; $('v-fov').textContent = settings.fov;
  $('set-vol').value = Math.round(settings.vol * 100); $('v-vol').textContent = Math.round(settings.vol * 100) + '%';
  $('set-chlen').value = settings.chLen; $('v-chlen').textContent = settings.chLen;
  $('set-chthick').value = settings.chThick; $('v-chthick').textContent = settings.chThick;
  $('set-chgap').value = settings.chGap; $('v-chgap').textContent = settings.chGap;
  $('set-chopacity').value = Math.round(settings.chOpacity * 100); $('v-chopacity').textContent = Math.round(settings.chOpacity * 100) + '%';
  $('ch-custom').value = settings.chColor;
  document.querySelectorAll('#ch-colors button').forEach(x => x.classList.toggle('active', x.dataset.c === settings.chColor));
  document.querySelectorAll('#seg-quality button').forEach(b => b.classList.toggle('active', b.dataset.v === settings.quality));
  document.querySelectorAll('#seg-diff button').forEach(b => b.classList.toggle('active', +b.dataset.v === settings.difficulty));
  document.querySelectorAll('#seg-dot button').forEach(b => b.classList.toggle('active', (b.dataset.v === '1') === settings.chDot));
  document.querySelectorAll('#seg-chstyle button').forEach(b => b.classList.toggle('active', b.dataset.v === settings.chStyle));
  document.querySelectorAll('#seg-outline button').forEach(b => b.classList.toggle('active', (b.dataset.v === '1') === settings.chOutline));
  $('enemy-custom').value = settings.enemyColor;
  document.querySelectorAll('#enemy-colors button').forEach(x => x.classList.toggle('active', x.dataset.c === settings.enemyColor));
  document.querySelectorAll('#seg-enemyglow button').forEach(b => b.classList.toggle('active', (b.dataset.v === '1') === settings.enemyGlow));
  document.querySelectorAll('#seg-enemytags button').forEach(b => b.classList.toggle('active', (b.dataset.v === '1') === settings.enemyTags));
  $('set-targetsize').value = Math.round(settings.targetSize * 100); $('v-targetsize').textContent = Math.round(settings.targetSize * 100) + '%';
  document.querySelectorAll('#seg-train-dur button').forEach(b => b.classList.toggle('active', +b.dataset.v === settings.trainDur));
  document.querySelectorAll('#train-drills .drill-card').forEach(b => b.classList.toggle('active', b.dataset.drill === settings.drill));
  updateTrainBest();
  $('backend-info').textContent = world.isWebGPU ? 'WebGPU 原生渲染 · 节点材质 + 泛光后期' : 'WebGL2 兼容模式（浏览器不支持 WebGPU）';
  $('backend-info').style.color = world.isWebGPU ? 'var(--green)' : 'var(--amber)';
}

export function updateStatsStrip() {
  $('stat-acc').textContent = stats.bestAcc ? Math.round(stats.bestAcc * 100) + '%' : '--';
  $('stat-hs').textContent = stats.bestHs ? Math.round(stats.bestHs * 100) + '%' : '--';
  $('stat-kills').textContent = stats.kills;
  $('stat-games').textContent = stats.games;
}

// ============ 联机大厅 ============
export function setNetStatus(msg, cls) {
  const e = $('net-status');
  e.textContent = msg;
  e.className = 'hint ' + (cls || '');
}

export function showNetEntry() {
  $('net-entry').classList.remove('hidden');
  $('net-room').classList.add('hidden');
}

export function renderRoom(room, youId) {
  $('net-entry').classList.add('hidden');
  $('net-room').classList.remove('hidden');
  $('room-code').textContent = room.code;
  $('room-map-name').textContent = MAP_META[room.map]?.name || room.map;
  const isHost = room.host === youId;
  $('room-players').innerHTML = room.players.map(p =>
    `<div class="room-player"><span class="rp-dot"></span><span>${escapeHtml(p.name)}</span>${p.id === youId ? '<span class="rp-you">你</span>' : ''}${p.id === room.host ? '<span class="rp-host">房主</span>' : ''}</div>`
  ).join('');
  const mapsWrap = $('room-maps');
  mapsWrap.innerHTML = '';
  for (const id of MAP_IDS) {
    const b = document.createElement('button');
    b.textContent = MAP_META[id].name;
    b.className = room.map === id ? 'active' : '';
    b.disabled = !isHost;
    b.addEventListener('click', () => api.onSetMap(id));
    mapsWrap.appendChild(b);
  }
  $('btn-room-start').classList.toggle('hidden', !isHost);
  $('room-hint').textContent = isHost
    ? (room.players.length > 1 ? '全员就绪，可以开战' : '等待玩家加入… 也可单人开始')
    : '等待房主开始对战';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ============ 结算 ============
export function renderEnd(result) {
  if (result.train) {
    const t = result.train;
    const rank = t.acc >= 0.85 ? 'S' : t.acc >= 0.7 ? 'A' : t.acc >= 0.5 ? 'B' : t.acc >= 0.3 ? 'C' : 'D';
    $('end-rank').textContent = rank;
    $('end-rank').classList.toggle('gold', t.best);
    $('end-title').textContent = t.best ? '新纪录 · 训练完成' : '训练完成';
    $('end-sub').textContent = result.sub;
    $('end-stats').innerHTML = `
      <div class="hl"><small>分数</small><b>${t.score}</b></div>
      <div class="hl"><small>${t.tracking ? '贴合率' : '命中率'}</small><b>${Math.round(t.acc * 100)}%</b></div>
      <div><small>命中</small><b>${t.hits}</b></div>
      <div><small>开火</small><b>${t.shots}</b></div>
      <div><small>时长</small><b>${t.duration}s</b></div>
      ${t.tracking ? `<div><small>贴合时间</small><b>${t.onTargetT.toFixed(1)}s</b></div>` : ''}`;
    $('end-train-note').classList.remove('hidden');
    $('end-train-note').innerHTML = t.best
      ? `突破历史最佳 <b>${t.score}</b> <span class="new-best">NEW BEST</span>`
      : `历史最佳 <b>${bestTrainScore(t.drill)}</b> · 继续练习冲击纪录`;
    $('end-table').classList.add('hidden');
    $('btn-again').textContent = '再练一次';
    $('btn-again').disabled = false;
    showMenu('endscreen');
    return;
  }
  $('end-rank').classList.remove('gold');
  $('end-train-note').classList.add('hidden');
  $('end-table').classList.remove('hidden');
  $('end-rank').textContent = result.rank;
  $('end-title').textContent = result.win ? '胜利 · 训练完成' : '对局结束';
  $('end-sub').textContent = result.sub;
  const acc = result.shots ? Math.round(result.hits / result.shots * 100) : 0;
  const hs = result.hits ? Math.round(result.headshots / result.hits * 100) : 0;
  $('end-stats').innerHTML = `
    <div class="hl"><small>击杀</small><b>${result.kills}</b></div>
    <div><small>死亡</small><b>${result.deaths}</b></div>
    <div class="hl"><small>命中率</small><b>${acc}%</b></div>
    <div class="hl"><small>爆头率</small><b>${hs}%</b></div>
    <div><small>爆头击杀</small><b>${result.hsKills}</b></div>
    <div><small>最高连杀</small><b>${result.bestStreak}</b></div>
    <div><small>K / D</small><b>${(result.kills / Math.max(1, result.deaths)).toFixed(2)}</b></div>
    <div><small>开火数</small><b>${result.shots}</b></div>`;
  $('end-body').innerHTML = result.table.map((r, i) =>
    `<tr class="${r.you ? 'you' : ''}"><td>${i + 1}</td><td>${escapeHtml(r.name)}</td><td>${r.kills}</td><td>${r.deaths}</td><td>${r.hs}</td><td>${r.acc}</td></tr>`
  ).join('');
  $('btn-again').textContent = result.online && !result.isHost ? '等待房主开始' : '再来一局';
  $('btn-again').disabled = result.online && !result.isHost;
  showMenu('endscreen');
}