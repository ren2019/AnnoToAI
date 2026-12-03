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
const server = createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end('<!doctype html><title>AnnoToAI Fixture</title><button onclick="this.textContent=\'Clicked\'">Host button</button><input aria-label="Host input"><main style="height:3000px"></main>');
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
  page.on('pageerror', error => errors.push(error.message));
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
    await host.waitFor();
    await page.keyboard.press('Escape');
    await host.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Host button' }).click();
    await page.getByRole('button', { name: 'Clicked' }).waitFor();
    await page.getByRole('textbox', { name: 'Host input' }).fill('host still works');
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => scrollY > 0);
    await inject();
    await host.waitFor();
    await page.reload();
    await host.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  });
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
