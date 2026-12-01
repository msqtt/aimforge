import puppeteer from 'puppeteer-core';
const URL = process.env.URL || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome-stable', headless: 'new', protocolTimeout: 120000,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-features=Vulkan', '--disable-gpu-sandbox', '--window-size=900,560']
});
const errs = [];
async function newPage() {
  const p = await browser.newPage();
  await p.setViewport({ width: 900, height: 560 });
  p.on('pageerror', e => { if (!/Pointer Lock/.test(e.message)) errs.push(e.message); });
  await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await p.waitForFunction('window.__aimforge && window.__aimforge.state !== "boot"', { timeout: 25000 });
  await sleep(1500);
  return p;
}
async function ensureRunning(p) {
  await p.evaluate(() => { const cp = document.getElementById('clickplay'); if (!cp.classList.contains('hidden')) cp.click(); });
  await sleep(200);
  await p.evaluate(() => { const g = window.__aimforge; g.testMode = true; if (g.paused) g.forceResume(); });
}
const p1 = await newPage();
const p2 = await newPage();
log('booted both on', URL);

await p1.bringToFront();
await p1.evaluate(()=>document.querySelector('.mode-card[data-mode="online"]').click());
await p1.evaluate(()=>document.getElementById('btn-start').click());
await p1.waitForFunction('window.__aimforge.net.connected', { timeout: 30000 });
await p1.evaluate(() => { document.getElementById('net-name').value = '主机测试'; });
await p1.evaluate(()=>document.getElementById('btn-create').click());
await p1.waitForFunction('window.__aimforge.net.code', { timeout: 20000 });
const code = await p1.evaluate(() => window.__aimforge.net.code);
log('room code:', code);

await p2.bringToFront();
await p2.evaluate(()=>document.querySelector('.mode-card[data-mode="online"]').click());
await p2.evaluate(()=>document.getElementById('btn-start').click());
await p2.waitForFunction('window.__aimforge.net.connected', { timeout: 30000 });
await p2.evaluate(() => { document.getElementById('net-name').value = '客机测试'; });
await p2.evaluate(c => { document.getElementById('join-code').value = c; }, code);
await p2.evaluate(()=>document.getElementById('btn-join').click());
await p2.waitForFunction('window.__aimforge.net.room && window.__aimforge.net.room.players.length >= 2', { timeout: 20000 });
log('p2 lobby players:', await p2.evaluate(() => window.__aimforge.net.room.players.length));

await p1.bringToFront();
await p1.evaluate(()=>document.getElementById('btn-room-start').click());
await p1.waitForFunction('window.__aimforge.state === "match" && window.__aimforge.match.remotes.size >= 1', { timeout: 30000 });
await p2.bringToFront();
await p2.waitForFunction('window.__aimforge.state === "match" && window.__aimforge.match.remotes.size >= 1', { timeout: 30000 });
await p1.bringToFront();
await ensureRunning(p1); await ensureRunning(p2);
await sleep(800);
log('p1:', JSON.stringify(await p1.evaluate(() => ({ state: window.__aimforge.state, remotes: window.__aimforge.match?.remotes.size, mode: window.__aimforge.match?.mode }))));
log('p2:', JSON.stringify(await p2.evaluate(() => ({ state: window.__aimforge.state, remotes: window.__aimforge.match?.remotes.size }))));

const shot = await p1.evaluate(() => {
  const g = window.__aimforge;
  const r = [...g.match.remotes.values()][0];
  g.player.pos.set(0, 0, -9); g.player.vel.set(0, 0, 0); g.player.alive = true; g.player.invulnT = 0;
  r.targetPos.set(0, 0, -13); r.pos.set(0, 0, -13);
  const eye = g.player.pos.y + g.player.eye;
  const dy = (r.pos.y + 1.3) - eye, dz = -4;
  g.player.yaw = Math.atan2(0, -dz); g.player.pitch = Math.atan2(dy, Math.hypot(0, dz));
  g.player.recoilP = g.player.recoilY = 0; g.mouse.dx = g.mouse.dy = 0;
  const ws = g.player.slots[0]; ws.ammo = 25; ws.reloadT = -1; ws.lastFire = -10;
  const before = g.player.shots;
  for (let i = 0; i < 8; i++) { g.mouse.leftEdge = true; g.mouse.left = true; g.stepSim(2); g.mouse.leftEdge = false; g.mouse.left = false; }
  return { shots: g.player.shots - before, hits: g.player.hits };
});
log('p1 shot:', JSON.stringify(shot));
await sleep(1500);
const p2hp = await p2.evaluate(() => ({ hp: window.__aimforge.player.hp, alive: window.__aimforge.player.alive }));
log('p2 hp after shots:', JSON.stringify(p2hp));
const ok = shot.shots > 0 && (p2hp.hp < 100 || !p2hp.alive);
log(ok ? 'ONLINE DAMAGE SYNC OK' : 'ONLINE SYNC FAIL');
log('ERRORS:', errs.length ? errs.join(' | ') : 'none');
await browser.close();
process.exit(ok && !errs.length ? 0 : 1);