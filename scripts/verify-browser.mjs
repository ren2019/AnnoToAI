import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const out = process.env.ANNOTOAI_EVIDENCE
  ? resolve(process.env.ANNOTOAI_EVIDENCE)
  : await mkdtemp(resolve(tmpdir(), 'annotoai-browser-'));
const profile = await mkdtemp(resolve(tmpdir(), 'annotoai-profile-'));
const downloads = resolve(out, 'downloads');
await mkdir(downloads, { recursive: true });
await mkdir(resolve(profile, 'Default'));
await writeFile(resolve(profile, 'Default/Preferences'), JSON.stringify({
  download: { default_directory: downloads, prompt_for_download: false },
}));
const dist = resolve('dist');
const headed = process.env.ANNOTOAI_HEADED === '1' || process.env.ANNOTOAI_NATIVE === '1';
const native = process.env.ANNOTOAI_NATIVE === '1';
const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end(`<!doctype html><html dir="ltr"><title>AnnoToAI Fixture</title>
    <style>[dir] button{background:none;border:0} body{margin:0;font:16px system-ui}
    header{position:sticky;top:0;background:#dde3f3;padding:12px;z-index:2}
    main{padding:20px;height:${request.url === '/long' ? 24000 : 3000}px}
    .cards{display:flex;gap:24px;margin:80px 0 24px}
    .card{width:150px;height:80px;background:#cde4ed;display:grid;place-items:center}
    iframe{width:200px;height:100px}</style>
    <header><button onclick="this.textContent='Clicked'">Host button</button>
    <input aria-label="Host input"></header>
    <main><div class="cards"><div id="duplicate" class="card">First card</div>
    <div id="duplicate" class="card">Second card</div></div>
    <iframe title="Frame" src="about:blank"></iframe></main></html>`);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;

const chrome = spawn(process.env.ANNOTOAI_CHROMIUM || chromium.executablePath(), [
  `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--no-proxy-server',
  ...(!headed ? ['--headless=new'] : []),
  ...(!native ? [`--load-extension=${dist}`] : []),
  ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
  '--window-size=1460,1020', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let chromeErrors = '';
chrome.stderr.on('data', data => { chromeErrors = (chromeErrors + data).slice(-8000); });
const reports = [];
const check = async (name, fn) => {
  const result = await fn();
  reports.push({ name, result: result ?? 'pass' });
  console.log('PASS', name, result ?? '');
};
async function poll(fn) {
  for (let tries = 0; tries < 100; tries++) {
    const result = await fn().catch(() => undefined);
    if (result) return result;
    await delay(100);
  }
  throw new Error('Browser state did not arrive');
}

let browser;
try {
  const devtools = await poll(() => readFile(resolve(profile, 'DevToolsActivePort'), 'utf8'));
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${devtools.split('\n')[0]}`, { noDefaults: true });
  const context = browser.contexts()[0];
  const manager = context.pages()[0];
  await manager.goto('chrome://extensions');
  if (native) {
    await manager.locator('#devMode').click();
    await Promise.all([
      manager.locator('#loadUnpacked').click({ timeout: 5000 }),
      delay(700).then(() => promisify(execFile)('osascript', ['scripts/choose-extension.applescript', String(chrome.pid), dist], { timeout: 10000 })),
    ]);
  }
  const item = manager.locator('extensions-item').filter({ hasText: 'AnnoToAI' });
  const id = await item.getAttribute('id', { timeout: 10000 });
  const worker = await poll(async () => context.serviceWorkers().find(worker => new URL(worker.url()).host === id));
  await check('unpacked extension registered', async () => ({
    id, browser: browser.version(), profile, downloads, loader: native ? 'Load unpacked button' : '--load-extension',
  }));
  const page = manager;
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error('Page error:', error.message); });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const host = page.locator('#annotoai');
  const inject = () => worker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({ url });
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'toggle' }, { frameId: 0 });
    } catch {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    }
  }, page.url());
  await check('three fresh documents contain no injected overlay', async () => {
    for (let iteration = 0; iteration < 3; iteration++) {
      await page.reload();
      assert.equal(await host.count(), 0);
    }
  });
  await check('activation, exit and page interactions', async () => {
    await inject();
    await host.getByRole('button', { name: '退出标注' }).waitFor();
    await page.keyboard.press('Escape');
    await host.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Host button' }).click();
    await page.getByRole('button', { name: 'Clicked' }).waitFor();
    await page.getByRole('textbox', { name: 'Host input' }).fill('host still works');
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => scrollY > 0);
    await inject();
    await host.getByRole('button', { name: '退出标注' }).waitFor();
    await page.reload();
    await host.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  });
  if (process.env.ANNOTOAI_STAGE !== '01') {
    const button = name => host.getByRole('button', { name, exact: true });
    const canvas = host.locator('canvas');
    const move = async (selector, click = false) => {
      const r = await page.locator(selector).first().boundingBox();
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      if (click) await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    };
    const note = async value => {
      await host.getByRole('textbox').fill(value);
      await button('确认').click();
    };
    const draw = async (name, from, to) => {
      await button(name).click();
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 5 });
      await page.mouse.up();
    };
    await page.evaluate(() => scrollTo(0, 0));
    await inject();
    await check('four tools, CSS reset, dark rendering, free point and double Escape', async () => {
      await draw('矩形', [20, 230], [400, 310]);
      await draw('箭头', [340, 330], [220, 250]);
      await button('编号').click();
      await move('.card', true);
      await note('Move the first card');
      await page.keyboard.down('Alt');
      await page.mouse.click(410, 180);
      await page.keyboard.up('Alt');
      await note('Free point');
      await move('iframe', true);
      await button('取消').click();
      await button('文字').click();
      await page.mouse.click(25, 220);
      await note('Readable text');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.screenshot({ path: resolve(out, 'annotations.png') });
      const ink = await canvas.evaluate(c => [...c.getContext('2d').getImageData(20, 230, 5, 1).data].some(Boolean));
      assert.equal(ink, true);
      await page.keyboard.press('Escape');
      await button('选择').waitFor();
      assert.equal(await button('选择').getAttribute('aria-pressed'), 'true');
      await page.keyboard.press('Escape');
      await host.waitFor({ state: 'detached' });
    });
    await check('long document uses viewport bitmap and document coordinates', async () => {
      await page.goto(origin + '/long');
      await inject();
      assert.equal(await canvas.getAttribute('data-mode'), 'viewport');
      assert.ok(await canvas.evaluate(c => c.height <= innerHeight * devicePixelRatio));
      await page.evaluate(() => scrollTo(0, 22000));
      await draw('矩形', [40, 150], [160, 230]);
      await page.waitForFunction(() => {
        const canvas = document.querySelector('#annotoai').shadowRoot.querySelector('canvas');
        return canvas.getContext('2d').getImageData(40 * devicePixelRatio, 170 * devicePixelRatio, 1, 1).data[3] > 0;
      });
      assert.deepEqual(errors, []);
    });
  }
} catch (error) {
  console.error(chromeErrors);
  throw error;
} finally {
  await writeFile(resolve(out, 'results.json'), JSON.stringify(reports, null, 2));
  console.log('Evidence:', out);
  server.close();
  await browser?.close();
  if (chrome.exitCode === null) chrome.kill();
}
