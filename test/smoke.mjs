import puppeteer from 'puppeteer-core';

const URL = 'http://localhost:8080';
const t0 = Date.now();
const log = (...a) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome-stable',
  headless: 'new',
  protocolTimeout: 60000,
  args: [
    '--no-sandbox', '--disable-setuid-sandbox',
    '--enable-unsafe-webgpu', '--use-angle=swiftshader',
    '--enable-features=Vulkan', '--disable-gpu-sandbox',
    '--window-size=1600,900'
  ]
});

const errors = [];
function watch(page, tag) {
  page.on('pageerror', e => errors.push(`${tag} PAGEERROR: ` + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${tag} CONSOLE: ` + m.text()); });
  page.setDefaultTimeout(8000);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function step(name, fn) {
  try { await fn(); log('OK', name); }
  catch (e) { log('FAIL', name, '::', e.message.split('\n')[0]); }
}
// 无头环境没有真实指针：锁定失败时走点击重试层，仍失败则强制恢复以便自动化继续
async function ensureRunning(p) {
  await p.evaluate(() => {
    const cp = document.getElementById('clickplay');
    if (!cp.classList.contains('hidden')) cp.click();
  });
  await sleep(250);
  await p.evaluate(() => {
    const g = window.__aimforge;
    g.testMode = true;
    if (g.paused) g.forceResume();
  });
}

const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 900 });
watch(page, 'P1');

await step('goto+boot', async () => {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction('window.__aimforge && window.__aimforge.state !== "boot"', { timeout: 20000 });
  await sleep(2500);
  const boot = await page.evaluate(() => ({
    state: window.__aimforge.state,
    backend: document.getElementById('backend-badge').textContent,
    bootError: !document.getElementById('boot-error').classList.contains('hidden'),
    mapCards: document.querySelectorAll('.map-card').length,
    weaponCards: document.querySelectorAll('.weapon-card').length
  }));
  log('boot:', JSON.stringify(boot));
  await page.screenshot({ path: '/tmp/af-1-menu.png' });
});

await step('map preview switch', async () => {
  await page.click('.map-card[data-map="polar"]');
  await sleep(1200);
  await page.screenshot({ path: '/tmp/af-2-polar-preview.png' });
  await page.click('.map-card[data-map="neon"]');
  await sleep(600);
});

await step('settings modal', async () => {
  await page.click('#btn-settings');
  await sleep(400);
  await page.screenshot({ path: '/tmp/af-3-settings.png' });
  await page.click('#btn-settings-close');
});

await step('crosshair editor', async () => {
  await page.click('#btn-settings');
  await sleep(300);
  await page.click('#seg-chstyle button[data-v="circle"]');
  await page.evaluate(() => {
    const r = document.getElementById('set-chlen');
    r.value = 14; r.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(200);
  const ch = await page.evaluate(() => ({
    style: window.__aimforge.settings.chStyle,
    len: window.__aimforge.settings.chLen,
    cls: document.getElementById('crosshair').className,
    rootLen: getComputedStyle(document.documentElement).getPropertyValue('--ch-len').trim(),
    ring: getComputedStyle(document.querySelector('#crosshair-preview .ch-ring')).display
  }));
  log('crosshair:', JSON.stringify(ch));
  if (ch.style !== 'circle' || ch.len !== 14 || !ch.cls.includes('ch-style-circle') || ch.rootLen !== '14px' || ch.ring !== 'block')
    throw new Error('crosshair editor state mismatch');
  await page.screenshot({ path: '/tmp/af-3b-crosshair.png' });
  await page.click('#seg-chstyle button[data-v="cross"]');
  await page.evaluate(() => {
    const r = document.getElementById('set-chlen');
    r.value = 9; r.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#btn-settings-close');
  await sleep(200);
});

await step('key rebind UI', async () => {
  await page.click('#btn-settings');
  await sleep(300);
  await page.click('.bind-key[data-a="forward"]');
  await sleep(150);
  await page.keyboard.press('j');
  await sleep(200);
  const r = await page.evaluate(() => ({
    bind: window.__aimforge.settings.binds.forward,
    label: document.querySelector('.bind-key[data-a="forward"]').textContent,
    hint: document.getElementById('mk-move').textContent
  }));
  log('rebind:', JSON.stringify(r));
  if (r.bind !== 'KeyJ' || r.label !== 'J' || !r.hint.includes('J')) throw new Error('rebind failed');
  await page.click('.bind-key[data-a="back"]');
  await sleep(120);
  await page.keyboard.press('j');
  await sleep(150);
  const dup = await page.evaluate(() => ({
    back: window.__aimforge.settings.binds.back,
    hint: document.getElementById('bind-hint').textContent
  }));
  log('dup reject:', JSON.stringify(dup));
  if (dup.back !== 'KeyS') throw new Error('duplicate bind was accepted');
  await page.evaluate(() => document.getElementById('bind-grid').scrollIntoView({ block: 'center' }));
  await sleep(200);
  await page.screenshot({ path: '/tmp/af-3c-binds.png' });
  await page.click('.bind-key[data-a="forward"]');
  await sleep(120);
  await page.keyboard.press('w');
  await sleep(150);
  const restored = await page.evaluate(() => window.__aimforge.settings.binds.forward);
  if (restored !== 'KeyW') throw new Error('restore rebind failed');
  await page.click('#btn-settings-close');
  await sleep(200);
});

await step('solo start', async () => {
  await page.evaluate(() => {
    if (!document.getElementById('settings').classList.contains('hidden')) document.getElementById('btn-settings-close').click();
  });
  await page.click('#btn-start');
  await sleep(1200);
  await ensureRunning(page);
  await sleep(2000);
  const m = await page.evaluate(() => ({
    state: window.__aimforge.state,
    bots: window.__aimforge.match?.bots.length,
    hp: window.__aimforge.player.hp,
    ammo: window.__aimforge.player.slots[0].ammo,
    hud: !document.getElementById('hud').classList.contains('hidden'),
    paused: window.__aimforge.paused,
    locked: window.__aimforge.locked,
    drawCalls: window.__aimforge.drawCalls,
    mapChildren: window.__aimforge.world.mapGroup.children.length
  }));
  log('match:', JSON.stringify(m));
  if (m.mapChildren > 30) throw new Error('static map not merged: ' + m.mapChildren);
  if (m.drawCalls > 260) throw new Error('draw calls too high: ' + m.drawCalls);
  await page.screenshot({ path: '/tmp/af-4-gameplay.png' });
});

await step('pause modal flow', async () => {
  await page.evaluate(() => window.__aimforge.pause());
  await sleep(250);
  const p1 = await page.evaluate(() => ({
    paused: window.__aimforge.paused,
    pause: !document.getElementById('pause').classList.contains('hidden')
  }));
  if (!p1.paused || !p1.pause) throw new Error('pause not shown');
  await page.click('#btn-pause-settings');
  await sleep(250);
  const p2 = await page.evaluate(() => ({
    pause: !document.getElementById('pause').classList.contains('hidden'),
    settings: !document.getElementById('settings').classList.contains('hidden')
  }));
  if (p2.pause || !p2.settings) throw new Error('settings-from-pause stacking wrong: ' + JSON.stringify(p2));
  await page.screenshot({ path: '/tmp/af-4b-pause-settings.png' });
  await page.click('#btn-settings-close');
  await sleep(250);
  const p3 = await page.evaluate(() => ({
    settings: !document.getElementById('settings').classList.contains('hidden'),
    pause: !document.getElementById('pause').classList.contains('hidden')
  }));
  if (p3.settings || !p3.pause) throw new Error('closing settings should return to pause: ' + JSON.stringify(p3));
  await page.click('#btn-resume');
  await sleep(400);
  const p4 = await page.evaluate(() => ({
    pause: !document.getElementById('pause').classList.contains('hidden'),
    settings: !document.getElementById('settings').classList.contains('hidden'),
    clickplay: !document.getElementById('clickplay').classList.contains('hidden'),
    paused: window.__aimforge.paused,
    locked: window.__aimforge.locked
  }));
  log('resume:', JSON.stringify(p4));
  if (p4.pause || p4.settings) throw new Error('resume left modals open');
  if (p4.clickplay) { await page.click('#clickplay'); await sleep(400); }
  await page.evaluate(() => window.__aimforge.pause());
  await sleep(200);
  await page.click('#btn-quit');
  await sleep(400);
  const p5 = await page.evaluate(() => ({
    state: window.__aimforge.state,
    pause: !document.getElementById('pause').classList.contains('hidden'),
    settings: !document.getElementById('settings').classList.contains('hidden'),
    help: !document.getElementById('help').classList.contains('hidden'),
    menu: !document.getElementById('mainmenu').classList.contains('hidden')
  }));
  log('quit:', JSON.stringify(p5));
  if (p5.state !== 'menu' || p5.pause || p5.settings || p5.help || !p5.menu) throw new Error('quit left modals open');
  await page.click('#btn-start');
  await sleep(1000);
  await ensureRunning(page);
  await sleep(800);
});

await step('move + shoot', async () => {
  await page.waitForFunction('window.__aimforge.player.alive', { timeout: 12000 });
  await page.evaluate(() => { window.__aimforge.keys.KeyW = true; });
  await sleep(700);
  await page.evaluate(() => { const g = window.__aimforge; g.keys.KeyW = false; g.mouse.left = true; });
  await sleep(600);
  await page.evaluate(() => { window.__aimforge.mouse.left = false; });
  const m = await page.evaluate(() => ({
    pos: window.__aimforge.player.pos.toArray().map(n => +n.toFixed(2)),
    shots: window.__aimforge.player.shots,
    ammo: window.__aimforge.player.slots[0].ammo,
    alive: window.__aimforge.player.alive,
    paused: window.__aimforge.paused,
    locked: window.__aimforge.locked
  }));
  log('move+shoot:', JSON.stringify(m));
});

await step('rebind movement in match', async () => {
  await page.evaluate(() => window.__aimforge.pause());
  await sleep(200);
  await page.click('#btn-pause-settings');
  await sleep(200);
  await page.click('.bind-key[data-a="forward"]');
  await sleep(120);
  await page.keyboard.press('j');
  await sleep(150);
  await page.click('#btn-settings-close');
  await sleep(200);
  await page.click('#btn-resume');
  await sleep(300);
  await ensureRunning(page);
  await sleep(400);
  await page.evaluate(() => { if (window.__aimforge.paused) window.__aimforge.forceResume(); });
  await page.waitForFunction('window.__aimforge.player.alive', { timeout: 12000 });
  const before = await page.evaluate(() => window.__aimforge.player.pos.toArray());
  await page.evaluate(() => { window.__aimforge.keys.KeyJ = true; });
  await sleep(700);
  await page.evaluate(() => { window.__aimforge.keys.KeyJ = false; });
  const after = await page.evaluate(() => window.__aimforge.player.pos.toArray());
  const moved = Math.hypot(after[0] - before[0], after[2] - before[2]);
  log('rebind move dist:', moved.toFixed(2));
  if (moved < 0.5) throw new Error('rebound forward key did not move player');
  await page.evaluate(() => {
    const g = window.__aimforge;
    g.settings.binds.forward = 'KeyW'; g.saveSettings(); g.syncKeyHints();
  });
});

await step('kill bot', async () => {
  await page.evaluate(() => window.__aimforge.killBot(0));
  await sleep(600);
  const r = await page.evaluate(() => ({
    kills: window.__aimforge.player.kills,
    feed: document.querySelectorAll('.kf-row').length,
    score: document.getElementById('score-you').textContent
  }));
  log('kill:', JSON.stringify(r));
  await page.screenshot({ path: '/tmp/af-5-kill.png' });
});

await step('death + respawn', async () => {
  await page.waitForFunction('window.__aimforge.player.alive', { timeout: 12000 });
  await page.evaluate(() => window.__aimforge.hurt(200));
  await sleep(400);
  const dead = await page.evaluate(() => ({
    alive: window.__aimforge.player.alive,
    rsp: !document.getElementById('respawn').classList.contains('hidden')
  }));
  log('dead:', JSON.stringify(dead));
  await page.screenshot({ path: '/tmp/af-6-respawn.png' });
  await page.waitForFunction('window.__aimforge.player.alive', { timeout: 12000 });
  const up = await page.evaluate(() => ({
    alive: window.__aimforge.player.alive, hp: window.__aimforge.player.hp,
    rspHidden: document.getElementById('respawn').classList.contains('hidden')
  }));
  log('respawn:', JSON.stringify(up));
});

await step('weapon switch + reload', async () => {
  await page.waitForFunction('window.__aimforge.player.alive', { timeout: 12000 });
  await page.evaluate(() => { window.__aimforge.keys.Digit2 = true; });
  await sleep(150);
  await page.evaluate(() => { window.__aimforge.keys.Digit2 = false; });
  const pistol = await page.evaluate(() => document.getElementById('weapon-name').textContent);
  await page.evaluate(() => { const g = window.__aimforge; g.keys.Digit1 = true; g.player.slots[0].ammo = 1; });
  await sleep(150);
  await page.evaluate(() => { const g = window.__aimforge; g.keys.Digit1 = false; g.mouse.left = true; });
  await sleep(350);
  await page.evaluate(() => { window.__aimforge.mouse.left = false; });
  const rl = await page.evaluate(() => ({ pistol: document.getElementById('weapon-name').textContent, reloading: window.__aimforge.player.slots[0].reloadT >= 0 }));
  log('switch/reload:', pistol, JSON.stringify(rl));
  await page.waitForFunction('window.__aimforge.player.slots[0].ammo === 25', { timeout: 8000 });
  const full = await page.evaluate(() => window.__aimforge.player.slots[0].ammo);
  log('ammo after reload:', full);
});

await step('scoreboard', async () => {
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab' })));
  await sleep(300);
  const sb = await page.evaluate(() => ({
    visible: !document.getElementById('scoreboard').classList.contains('hidden'),
    rows: document.querySelectorAll('#sb-body tr').length
  }));
  log('scoreboard:', JSON.stringify(sb));
  await page.screenshot({ path: '/tmp/af-7-scoreboard.png' });
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Tab' })));
});

await step('scope ADS', async () => {
  await page.evaluate(() => { const g = window.__aimforge; g.settings.weapon = 'op9'; g.quitMatch(); });
  await sleep(400);
  await page.evaluate(() => { window.__aimforge.startSolo(); });
  await ensureRunning(page);
  await page.waitForFunction('window.__aimforge.player.alive', { timeout: 12000 });
  await page.evaluate(() => { window.__aimforge.mouse.right = true; });
  await page.waitForFunction('!document.getElementById("scope").classList.contains("hidden")', { timeout: 8000 });
  log('scope visible: true');
  await page.screenshot({ path: '/tmp/af-8-scope.png' });
  await page.evaluate(() => { window.__aimforge.mouse.right = false; });
});

await step('end screen + again', async () => {
  await page.evaluate(() => window.__aimforge.endNow());
  await sleep(500);
  const end = await page.evaluate(() => ({
    state: window.__aimforge.state,
    rank: document.getElementById('end-rank').textContent,
    rows: document.querySelectorAll('#end-body tr').length
  }));
  log('end:', JSON.stringify(end));
  await page.screenshot({ path: '/tmp/af-9-end.png' });
  await page.click('#btn-again');
  await sleep(700);
  await ensureRunning(page);
  log('again state:', await page.evaluate(() => window.__aimforge.state));
});

await step('quit to menu', async () => {
  await page.evaluate(() => window.__aimforge.quitMatch());
  await sleep(400);
  log('state:', await page.evaluate(() => window.__aimforge.state));
});

// ---------- 联机（独立浏览器实例 = 独立 GPU 进程，模拟真实局域网两台机器） ----------
const browser2 = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome-stable',
  headless: 'new',
  protocolTimeout: 60000,
  args: [
    '--no-sandbox', '--disable-setuid-sandbox',
    '--enable-unsafe-webgpu', '--use-angle=swiftshader',
    '--enable-features=Vulkan', '--disable-gpu-sandbox',
    '--window-size=1280,800'
  ]
});
const page2 = await browser2.newPage();
await page2.setViewport({ width: 1280, height: 800 });
watch(page2, 'P2');

await step('p2 boot', async () => {
  await page2.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page2.waitForFunction('window.__aimforge && window.__aimforge.state !== "boot"', { timeout: 20000 });
  await sleep(1500);
  log('p2 boot:', JSON.stringify(await page2.evaluate(() => ({
    state: window.__aimforge.state,
    backend: document.getElementById('backend-badge').textContent,
    bootError: !document.getElementById('boot-error').classList.contains('hidden')
  }))));
});

let roomCode = '';
await page.evaluate(() => { window.__aimforge.settings.weapon = 'arx'; });
await step('p1 create room', async () => {
  await page.click('.mode-card[data-mode="online"]');
  await page.click('#btn-start');
  await sleep(700);
  await page.evaluate(() => { document.getElementById('net-name').value = '主机测试'; });
  await page.click('#btn-create');
  await sleep(900);
  roomCode = await page.evaluate(() => document.getElementById('room-code').textContent);
  log('room code:', roomCode);
  await page.screenshot({ path: '/tmp/af-10-lobby.png' });
});

await step('p2 join room', async () => {
  await page2.click('.mode-card[data-mode="online"]');
  await page2.click('#btn-start');
  await sleep(700);
  await page2.evaluate(() => { document.getElementById('net-name').value = '客机测试'; });
  await page2.evaluate(code => { document.getElementById('join-code').value = code; }, roomCode);
  await page2.click('#btn-join');
  await sleep(900);
  log('p2 lobby players:', await page2.evaluate(() => document.querySelectorAll('.room-player').length));
});

await step('host start online match', async () => {
  await page.click('#btn-room-start');
  await sleep(1400);
  await ensureRunning(page);
  await ensureRunning(page2);
  await sleep(1200);
  log('p1:', JSON.stringify(await page.evaluate(() => ({
    state: window.__aimforge.state, remotes: window.__aimforge.match?.remotes.size, mode: window.__aimforge.match?.mode
  }))));
  log('p2:', JSON.stringify(await page2.evaluate(() => ({
    state: window.__aimforge.state, remotes: window.__aimforge.match?.remotes.size
  }))));
  await page.screenshot({ path: '/tmp/af-11-online.png' });
});

await step('remote movement sync', async () => {
  await page2.evaluate(() => { window.__aimforge.keys.KeyW = true; });
  await sleep(1200);
  await page2.evaluate(() => { window.__aimforge.keys.KeyW = false; });
  await sleep(500);
  const r = await page.evaluate(() => {
    const r = [...window.__aimforge.match.remotes.values()][0];
    return r ? { pos: r.pos.toArray().map(n => +n.toFixed(2)), alive: r.alive } : null;
  });
  log('remote on p1:', JSON.stringify(r));
});

await step('p1 hits p2 (server damage)', async () => {
  await page.waitForFunction('window.__aimforge.player.alive', { timeout: 12000 });
  // 把双方放到开阔地，避免掩体挡弹；p1 在 (3,12) 朝 -X 方向的 p2(0,12) 射击
  await page2.evaluate(() => { const g = window.__aimforge; g.teleport(0, 12); g.player.vel.set(0, 0, 0); g.player.invulnT = 0; });
  await sleep(400);
  const shot = await page.evaluate(() => {
    const g = window.__aimforge;
    g.teleport(3, 12); g.player.vel.set(0, 0, 0);
    g.player.invulnT = 0;
    // 让本端远程实体精确落在 p2 的位置，避免插值滞后导致瞄准落空
    const r = [...g.match.remotes.values()][0];
    if (r) { r.pos.set(0, 0, 12); r.targetPos.set(0, 0, 12); r.alive = true; }
    const dx = (r ? r.pos.x : 0) - g.player.pos.x;
    const dz = (r ? r.pos.z : 12) - g.player.pos.z;
    g.player.yaw = Math.atan2(-dx, -dz);
    g.player.pitch = -0.04;
    g.player.recoilP = g.player.recoilY = 0;
    g.player.slots[0].ammo = 25; g.player.slots[0].reloadT = -1; g.player.slots[0].lastFire = -10;
    g.mouse.left = true; g.mouse.leftEdge = true;
    g.stepSim(40); // 确定性推进仿真开火，避免低帧率下实时窗口不稳定
    g.mouse.left = false; g.mouse.leftEdge = false;
    return { shots: g.player.shots, hits: g.player.hits, remote: r ? r.pos.toArray() : null, yaw: g.player.yaw };
  });
  log('p1 shots:', JSON.stringify(shot));
  await page2.waitForFunction('window.__aimforge.player.hp < 100 || !window.__aimforge.player.alive', { timeout: 12000 });
  log('p2 hp:', await page2.evaluate(() => ({ hp: window.__aimforge.player.hp, alive: window.__aimforge.player.alive })));
  await page.screenshot({ path: '/tmp/af-12-online-hit.png' });
});

await step('p2 leave cleanup', async () => {
  await page2.close();
  await sleep(900);
  log('remotes after leave:', await page.evaluate(() => window.__aimforge.match?.remotes.size));
});

log('ERRORS:', errors.length ? '\n' + errors.join('\n') : 'none');
await browser.close();
await browser2.close();
process.exit(0);