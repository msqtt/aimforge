const KEY = 'aimforge.settings.v1';
const STATS_KEY = 'aimforge.stats.v1';
const TRAIN_KEY = 'aimforge.train.v1';

export const CH_COLORS = ['#10303c', '#0fb5ba', '#16b981', '#f5a524', '#2f7bf6', '#8b5cf6'];
export const ENEMY_COLORS = ['#f5a524', '#8b5cf6', '#0fb5ba', '#16b981', '#2f7bf6', '#10303c'];

export const DEFAULTS = {
  sens: 0.35,
  fov: 74,
  vol: 0.8,
  quality: 'med',
  chColor: '#0fb5ba',
  chDot: true,
  chStyle: 'cross',
  chLen: 9,
  chThick: 2,
  chGap: 5,
  chOutline: true,
  chOpacity: 1,
  enemyColor: '#f5a524',
  enemyGlow: true,
  enemyTags: true,
  difficulty: 1,
  botCount: 4,
  weapon: 'arx',
  secondary: 'shf',
  map: 'neon',
  drill: 'grid3',
  trainDur: 60,
  targetSize: 0.7,
  name: '',
  binds: {
    forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD',
    walk: 'ShiftLeft', crouch: 'ControlLeft', jump: 'Space',
    reload: 'KeyR', slot1: 'Digit1', slot2: 'Digit2', slot3: 'Digit3',
    inspect: 'KeyF', scoreboard: 'Tab'
  }
};

export const settings = { ...DEFAULTS, binds: { ...DEFAULTS.binds } };

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      Object.assign(settings, saved, { binds: { ...DEFAULTS.binds, ...(saved.binds || {}) } });
    }
  } catch { /* 忽略损坏的存档 */ }
  if (!settings.name) settings.name = '训练员' + Math.floor(100 + Math.random() * 900);
}

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* 隐私模式 */ }
}

export function resetSettings() {
  Object.assign(settings, DEFAULTS, { name: settings.name, binds: { ...DEFAULTS.binds } });
  saveSettings();
}

export const stats = { games: 0, kills: 0, bestAcc: 0, bestHs: 0 };

export function loadStats() {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (raw) Object.assign(stats, JSON.parse(raw));
  } catch { /* noop */ }
}

export function recordMatch(result) {
  stats.games++;
  stats.kills += result.kills;
  if (result.shots > 10) {
    stats.bestAcc = Math.max(stats.bestAcc, result.hits / result.shots);
    stats.bestHs = Math.max(stats.bestHs, result.headshots / Math.max(1, result.hits));
  }
  try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch { /* noop */ }
}

// ============ 练枪成绩记录 ============
export const trainHistory = [];

export function loadTrainHistory() {
  try {
    const raw = localStorage.getItem(TRAIN_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) trainHistory.push(...arr.slice(0, 60));
    }
  } catch { /* noop */ }
}

export function bestTrainScore(drill) {
  let best = 0;
  for (const r of trainHistory) if (r.drill === drill && r.score > best) best = r.score;
  return best;
}

// 返回是否为该项目的历史最佳
export function recordTrain(result) {
  const prevBest = bestTrainScore(result.drill);
  const entry = {
    drill: result.drill, score: result.score, hits: result.hits, shots: result.shots,
    acc: result.acc, duration: result.duration, date: Date.now(), best: result.score > prevBest
  };
  trainHistory.unshift(entry);
  if (trainHistory.length > 60) trainHistory.length = 60;
  try { localStorage.setItem(TRAIN_KEY, JSON.stringify(trainHistory)); } catch { /* noop */ }
  return entry.best;
}

export function clearTrainHistory() {
  trainHistory.length = 0;
  try { localStorage.removeItem(TRAIN_KEY); } catch { /* noop */ }
}