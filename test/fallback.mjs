import puppeteer from 'puppeteer-core';

const URL = 'http://localhost:8080';
const t0 = Date.now();
const log = (...a) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 无 WebGPU 标志 → 验证 WebGL2 回退 + 比赛中 resize
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome-stable',
  headless: 'new',
  protocolTimeout: 30000,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-webgpu',
    '--use-angle=swiftshader', '--disable-gpu-sandbox', '--window-size=1280,800']
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const errors = [];
page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message.split('\n')[0]));
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('ERR_CONNECTION')) errors.push('CONSOLE: ' + m.text().slice(0, 140)); });
page.setDefaultTimeout(10000);

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
await page.waitForFunction('window.__aimforge && window.__aimforge.state !== "boot"', { timeout: 25000 });
await sleep(1500);
log('boot:', JSON.stringify(await page.evaluate(() => ({
  state: window.__aimforge.state,
  backend: document.getElementById('backend-badge').textContent,
  bootError: !document.getElementById('boot-error').classList.contains('hidden')
}))));
await page.screenshot({ path: '/tmp/af-fallback-menu.png' });

await page.click('#btn-start');
await sleep(1000);
await page.evaluate(() => {
  const cp = document.getElementById('clickplay');
  if (!cp.classList.contains('hidden')) cp.click();
});
await sleep(300);
await page.evaluate(() => {
  const g = window.__aimforge;
  g.testMode = true;
  if (g.paused) g.forceResume();
  g.mouse.left = true;
});
await page.waitForFunction('window.__aimforge.player.shots > 2', { timeout: 15000 });
await page.evaluate(() => { window.__aimforge.mouse.left = false; });
log('webgl2 sim OK, shots:', await page.evaluate(() => window.__aimforge.player.shots));
await page.screenshot({ path: '/tmp/af-fallback-game.png' });

await page.setViewport({ width: 900, height: 600 });
await sleep(900);
log('resize:', JSON.stringify(await page.evaluate(() => {
  const c = document.getElementById('gl');
  return { css: [c.clientWidth, c.clientHeight], buf: [c.width, c.height] };
})));
await page.evaluate(() => { window.__aimforge.mouse.left = true; });
await sleep(700);
await page.evaluate(() => { window.__aimforge.mouse.left = false; });
log('shots after resize:', await page.evaluate(() => window.__aimforge.player.shots));
await page.screenshot({ path: '/tmp/af-fallback-resized.png' });

log('ERRORS:', errors.length ? '\n' + errors.join('\n') : 'none');
await browser.close();
process.exit(0);