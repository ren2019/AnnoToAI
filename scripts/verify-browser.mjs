import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, X509Certificate } from 'node:crypto';
import { createServer } from 'node:https';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { recordPage } from './browser-video.mjs';

const evidenceRoot = process.env.ANNOTOAI_EVIDENCE ? resolve(process.env.ANNOTOAI_EVIDENCE) : tmpdir();
await mkdir(evidenceRoot, { recursive: true });
const out = await mkdtemp(resolve(evidenceRoot, 'annotoai-browser-'));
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
const certPath = resolve(profile, 'fixture.crt');
const keyPath = resolve(profile, 'fixture.key');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
  '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost', '-keyout', keyPath, '-out', certPath],
{ stdio: 'ignore' });
const cert = await readFile(certPath);
const key = await readFile(keyPath);
const spki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ format: 'der', type: 'spki' })).digest('base64');
const server = createServer({ cert, key }, (request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (request.url === '/frame') return response.end('<title>Cross origin frame</title><button>Frame button</button>');
  const page = request.url === '/a' ? 'Page A' : request.url === '/b' ? 'Page B' : 'AnnoToAI Fixture';
  const paper = request.url === '/a' ? '#f5f8fc' : request.url === '/b' ? '#f6faf0' : 'white';
  response.end(`<!doctype html><html dir="ltr"><title>${page}</title>
    <style>[dir] button{background:none;border:0} body{margin:0;font:16px system-ui;background:${paper}} textarea,input{caret-color:transparent}
    header{position:sticky;top:0;background:#dde3f3;padding:12px;z-index:2}
    main{padding:20px;height:${request.url === '/long' ? 24000 : 3000}px}
    .cards{display:flex;gap:24px;margin:80px 0 24px}
    .card{width:150px;height:80px;background:#cde4ed;display:grid;place-items:center}
    iframe{width:200px;height:100px}</style>
    <header><button onclick="this.textContent='Clicked'">Host button</button>
    <input aria-label="Host input"><textarea aria-label="Paste receiver" onpaste="window.paste = Promise.all(Array.from(event.clipboardData.items, async item => item.kind === 'file' ? {type:item.type, bytes:Array.from(new Uint8Array(await item.getAsFile().arrayBuffer()))} : {type:item.type, text:await new Promise(r=>item.getAsString(r))}))"></textarea></header>
    <main><div class="cards"><div id="duplicate" class="card">First card</div>
    <div id="duplicate" class="card">Second card</div></div>
    <iframe title="Frame" src="${request.url === '/iframe' ? 'https://localhost:' + server.address().port + '/frame' : 'about:blank'}"></iframe></main></html>`);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `https://127.0.0.1:${server.address().port}`;

let chrome;
let chromeErrors = '';
let browser;

async function startChromium(windowed, installByFlag) {
  const portFile = resolve(profile, 'DevToolsActivePort');
  await rm(portFile, { force: true });
  chrome = spawn(process.env.ANNOTOAI_CHROMIUM || chromium.executablePath(), [
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    `--ignore-certificate-errors-spki-list=${spki}`,
    '--disable-background-networking', '--disable-component-update', '--no-proxy-server',
    ...(!windowed ? ['--headless=new', '--force-device-scale-factor=2'] : []),
    ...(installByFlag ? [`--load-extension=${dist}`] : []),
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    '--window-size=1460,1070', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  chrome.stderr.on('data', data => { chromeErrors = (chromeErrors + data).slice(-8000); });
  const devtools = await poll(() => readFile(portFile, 'utf8'));
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${devtools.split('\n')[0]}`, { noDefaults: true });
  return browser.contexts()[0];
}

async function stopChromium() {
  if (!chrome || chrome.exitCode !== null || chrome.signalCode !== null) return;
  const exited = once(chrome, 'exit');
  if (browser?.isConnected()) {
    const cdp = await browser.newBrowserCDPSession().catch(() => undefined);
    await cdp?.send('Browser.close').catch(() => undefined);
    await Promise.race([exited, delay(3000)]);
  }
  if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill();
  await exited;
}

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

try {
  let context = await startChromium(headed, !native);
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
  if (native) {
    await manager.evaluate(extensionId => new Promise((resolve, reject) => {
      chrome.developerPrivate.updateExtensionConfiguration({ extensionId, pinnedToToolbar: true }, () => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve();
      });
    }), id);
    await manager.screenshot({ path: resolve(out, 'load-unpacked.png') });
  }
  const findWorker = () => poll(async () => context.serviceWorkers().find(worker => new URL(worker.url()).host === id));
  let worker = await findWorker();
  await check('unpacked extension registered', async () => ({
    id, browser: browser.version(), profile, downloads, loader: native ? 'Load unpacked button' : '--load-extension',
  }));
  let page = manager;
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error('Page error:', error.message); });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  let host = page.locator('#annotoai');
  const inject = () => worker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({ url });
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'toggle' }, { frameId: 0 });
    } catch {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    }
  }, page.url());
  const nativeAction = () => promisify(execFile)('swift', ['scripts/browser-action.swift', String(chrome.pid)], { timeout: 20000 });
  const nativeShortcut = () => promisify(execFile)('osascript', ['scripts/browser-shortcut.applescript', String(chrome.pid)], { timeout: 10000 });
  const pressEscape = () => page.keyboard.press('Escape');
  if (native) {
    await check('native toolbar action and registered keyboard shortcut toggle the same overlay', async () => {
      const commands = await worker.evaluate(() => chrome.commands.getAll());
      assert.ok(commands.find(command => command.name === 'toggle').shortcut);
      const toolbar = host.getByRole('button', { name: '退出标注' });
      await nativeAction();
      await toolbar.waitFor();
      await nativeShortcut();
      await host.waitFor({ state: 'detached' });
      await nativeShortcut();
      await toolbar.waitFor();
      await nativeAction();
      await host.waitFor({ state: 'detached' });
      return commands.find(command => command.name === 'toggle').shortcut;
    });
    await stopChromium();
    context = await startChromium(false, false);
    page = context.pages()[0];
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => { errors.push(error.message); console.error('Page error:', error.message); });
    host = page.locator('#annotoai');
    await check('same isolated profile retained the native unpacked install without a load flag', async () => {
      await page.goto('chrome://extensions');
      const extension = page.locator('extensions-item').filter({ hasText: 'AnnoToAI' });
      assert.equal(await extension.getAttribute('id'), id);
      worker = await findWorker();
      return { id, profile };
    });
    await page.goto(origin);
  }
  const stopDemo = process.env.ANNOTOAI_RECORD === '1' ? await recordPage(context, page, out) : null;
  await check('three fresh documents contain no injected overlay', async () => {
    for (let iteration = 0; iteration < 3; iteration++) {
      await page.reload();
      assert.equal(await host.count(), 0);
    }
  });
  await check('activation, exit and page interactions', async () => {
    await inject();
    await host.getByRole('button', { name: '退出标注' }).waitFor();
    await page.bringToFront();
    await host.getByRole('button', { name: '选择' }).focus();
    await page.waitForFunction(() => {
      const shadow = document.querySelector('#annotoai')?.shadowRoot;
      return shadow && !shadow.querySelector('button[aria-label="复制本页"]')?.disabled;
    });
    await pressEscape();
    await host.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Host button' }).click();
    await page.getByRole('button', { name: 'Clicked' }).waitFor();
    await page.getByRole('textbox', { name: 'Host input' }).fill('host still works');
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => scrollY > 0);
    await inject();
    await host.getByRole('button', { name: '退出标注' }).waitFor();
    await host.getByRole('button', { name: '退出标注' }).click();
    await host.waitFor({ state: 'detached' });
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
      await page.evaluate(() => { document.body.style.background = '#202128'; });
      await page.screenshot({ path: resolve(out, 'annotations.png') });
      const ink = await canvas.evaluate(c => [...c.getContext('2d').getImageData(20 * devicePixelRatio, 230 * devicePixelRatio, 5, 1).data].some(Boolean));
      assert.equal(ink, true);
      await pressEscape();
      await host.locator('button[aria-label="选择"][aria-pressed="true"]').waitFor();
      await pressEscape();
      await host.waitFor({ state: 'detached' });
    });
    const paste = async () => {
        const receiver = page.getByRole('textbox', { name: 'Paste receiver' });
        await receiver.focus();
        await page.evaluate(() => { window.paste = undefined; });
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V');
        await page.waitForFunction(() => window.paste);
        return await page.evaluate(() => window.paste);
    };
    if (process.env.ANNOTOAI_STAGE !== '02') {
      await check('real ClipboardItem paste contains viewport PNG and Markdown after a five-second delay', async () => {
        await inject();
        await worker.evaluate(() => {
          const original = chrome.tabs.captureVisibleTab;
          globalThis.restoreCapture = () => { chrome.tabs.captureVisibleTab = original; };
          chrome.tabs.captureVisibleTab = async (...args) => {
            await new Promise(resolve => setTimeout(resolve, 5000));
            return await original(...args);
          };
        });
        const start = performance.now();
        await button('复制本页').click();
        await host.getByText('已复制图片和文字').waitFor({ timeout: 12000 });
        await worker.evaluate(() => globalThis.restoreCapture());
        const elapsedMs = Math.round(performance.now() - start);
        await button('退出标注').click();
        const payload = await paste();
        const image = Buffer.from(payload.find(item => item.type === 'image/png').bytes);
        const text = payload.find(item => item.type === 'text/plain').text;
        assert.match(text, /① Move the first card[\s\S]*Selector: .*nth-of-type\(1\)[\s\S]*② Free point/);
        assert.match(text, /Readable text/);
        const png = PNG.sync.read(image);
        assert.ok(png.width > 0 && png.height < 1600);
        assert.ok(png.data.some((value, i, data) => i % 4 === 0 && value > 220 && data[i + 1] < 90 && data[i + 2] < 100));
        await writeFile(resolve(out, 'pasted.png'), image);
        await writeFile(resolve(out, 'pasted.md'), text);
        return { elapsedMs, width: png.width, height: png.height, pngBytes: image.length, textBytes: Buffer.byteLength(text) };
      });
    }
    if (!['02', '03'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('actual disk downloads produce three files and a three-entry ZIP', async () => {
        await inject();
        const base = resolve(downloads, 'AnnoToAI');
        const start = performance.now();
        await button('另存').click();
        await host.getByText('已另存散文件').waitFor({ timeout: 12000 });
        const looseMs = Math.round(performance.now() - start);
        const [loose] = await readdir(base);
        const files = await readdir(resolve(base, loose));
        assert.deepEqual(files.sort(), ['changes.json', 'changes.md', 'shot.png']);
        const json = JSON.parse(await readFile(resolve(base, loose, 'changes.json'), 'utf8'));
        assert.equal(json.items[0].note, 'Move the first card');
        assert.equal(json.items[1].target, null);
        const looseBytes = (await Promise.all(files.map(file => readFile(resolve(base, loose, file))))).reduce((sum, file) => sum + file.length, 0);
        await button('设置').click();
        await host.getByRole('radio', { name: 'ZIP' }).click();
        await pressEscape();
        const zipStart = performance.now();
        await button('另存').click();
        await host.getByText('已另存 ZIP').waitFor({ timeout: 12000 });
        const zipMs = Math.round(performance.now() - zipStart);
        const zipped = (await readdir(base)).find(name => name !== loose);
        const zip = resolve(base, zipped, 'pack.zip');
        assert.match(execFileSync('unzip', ['-t', zip], { encoding: 'utf8' }), /No errors detected/);
        assert.deepEqual(execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n').sort(), files);
        const looseImage = PNG.sync.read(await readFile(resolve(base, loose, 'shot.png')));
        const zipImage = PNG.sync.read(execFileSync('unzip', ['-p', zip, 'shot.png']));
        assert.deepEqual([zipImage.width, zipImage.height], [looseImage.width, looseImage.height]);
        assert.match(execFileSync('unzip', ['-p', zip, 'changes.md'], { encoding: 'utf8' }), /Move the first card/);
        await page.reload();
        if (['04', '05', '06', '07'].includes(process.env.ANNOTOAI_STAGE)) await inject();
        else await button('设置').waitFor();
        await button('设置').click();
        assert.equal(await host.getByRole('radio', { name: 'ZIP' }).getAttribute('aria-checked'), 'true');
        return { looseBytes, looseMs, zipBytes: (await readFile(zip)).length, zipMs };
      });
    }
    if (stopDemo) await check('single-page demo recording', stopDemo);
    if (!['02', '03', '04'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('edit text, move, delete, undo, redo, mutually exclusive panels and badge', async () => {
        await page.evaluate(() => scrollTo(0, 0));
        await button('设置').click();
        await button('本页标注列表').click();
        await host.getByRole('region', { name: '本页标注列表' }).waitFor();
        if (!['05', '06', '07'].includes(process.env.ANNOTOAI_STAGE)) await button('清空本页').click();
        assert.equal(await host.getByRole('region', { name: '设置' }).count(), 0);
        await page.mouse.click(580, 360);
        await host.getByRole('region', { name: '本页标注列表' }).waitFor({ state: 'detached' });
        await button('文字').click();
        await page.mouse.click(310, 390);
        await note('Before edit');
        await button('选择').click();
        await page.mouse.dblclick(330, 390);
        await note('Edited note');
        await page.mouse.move(330, 390);
        await page.mouse.down();
        await page.mouse.move(375, 450, { steps: 6 });
        await page.mouse.up();
        await page.mouse.dblclick(375, 450);
        assert.equal(await host.getByRole('textbox').inputValue(), 'Edited note');
        await button('取消').click();
        await page.keyboard.press('Delete');
        await button('本页标注列表').click();
        await host.getByText('本页还没有标注。').waitFor();
        await button('撤销').click();
        await host.getByText('Edited note', { exact: false }).first().waitFor();
        await button('重做').click();
        await host.getByText('本页还没有标注。').waitFor();
        await button('撤销').click();
        const text = await worker.evaluate(async url => {
          const [tab] = await chrome.tabs.query({ url });
          return await chrome.action.getBadgeText({ tabId: tab.id });
        }, page.url());
        assert.equal(text, '1');
        await pressEscape();
        await host.getByRole('region', { name: '本页标注列表' }).waitFor({ state: 'detached' });
      });
    }
    if (!['02', '03', '04', '05'].includes(process.env.ANNOTOAI_STAGE)) {
      const isolated = (func, args = []) => worker.evaluate(async ({ url, code, args }) => {
        const [tab] = await chrome.tabs.query({ url });
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (code, args) => globalThis[code](...args), args: [code, args],
        });
        return result?.result;
      }, { url: page.url(), code: func, args });
      await check('clipboard denial falls back to PNG download and a second real text paste', async () => {
        const tab = await worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, page.url());
        await worker.evaluate(async tabId => {
          await chrome.scripting.executeScript({ target: { tabId }, func: () => {
            globalThis.restoreClipboard = () => { delete navigator.clipboard.write; };
            navigator.clipboard.write = () => Promise.reject(new DOMException('Simulated image denial', 'NotAllowedError'));
          }});
        }, tab);
        await button('复制本页').click();
        await host.getByText('图文复制失败，截图已下载。', { exact: false }).waitFor();
        await isolated('restoreClipboard');
        await button('复制文字').click();
        await host.getByText('已复制文字', { exact: true }).waitFor();
        await button('退出标注').click();
        const result = await paste();
        assert.match(result.find(item => item.type === 'text/plain').text, /Edited note/);
        assert.equal(result.some(item => item.type === 'image/png'), false);
      });
      await check('1440×900 DPR 2 high-image fixture fits the PNG budget and oversized headers fail safely', async () => {
        await page.goto(origin + '/picture');
        await inject();
        await page.evaluate(() => {
          const raster = document.createElement('canvas');
          raster.width = 1440;
          raster.height = 900;
          const c = raster.getContext('2d');
          const pixels = c.createImageData(raster.width, raster.height);
          let seed = 29;
          for (let y = 0; y < raster.height; y++) for (let x = 0; x < raster.width; x++) {
            const i = (y * raster.width + x) * 4;
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const noise = seed >>> 27;
            pixels.data[i] = (x / 8 + y / 13 + noise) % 256;
            pixels.data[i + 1] = (y / 5 + x / 19 + noise) % 256;
            pixels.data[i + 2] = (x / 17 + y / 6 + noise) % 256;
            pixels.data[i + 3] = 255;
          }
          c.putImageData(pixels, 0, 0);
          raster.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:100;pointer-events:none';
          document.body.append(raster);
        });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
        await worker.evaluate(() => {
          const original = chrome.tabs.captureVisibleTab;
          globalThis.captureProbe = {};
          globalThis.restoreCapture = () => { chrome.tabs.captureVisibleTab = original; };
          chrome.tabs.captureVisibleTab = async (...args) => {
            const capture = await original(...args);
            const blob = await (await fetch(capture)).blob();
            const header = new DataView(await blob.slice(0, 24).arrayBuffer());
            globalThis.captureProbe = { bytes: blob.size, width: header.getUint32(16), height: header.getUint32(20) };
            return capture;
          };
        });
        await button('另存').click();
        await host.getByText('已另存 ZIP').waitFor({ timeout: 15000 });
        const raw = await worker.evaluate(() => { globalThis.restoreCapture(); return globalThis.captureProbe; });
        const folder = resolve(downloads, 'AnnoToAI');
        const last = (await readdir(folder)).sort().at(-1);
        const bytes = execFileSync('unzip', ['-p', resolve(folder, last, 'pack.zip'), 'shot.png'], { maxBuffer: 2_100_000 });
        const image = PNG.sync.read(bytes);
        const data = JSON.parse(execFileSync('unzip', ['-p', resolve(folder, last, 'pack.zip'), 'changes.json'], { encoding: 'utf8' }));
        assert.deepEqual([raw.width, raw.height], [2880, 1800]);
        assert.deepEqual(data.env.viewport, { width: 1440, height: 900 });
        assert.equal(data.env.dpr, 2);
        assert.ok(Math.max(image.width, image.height) <= 2048 && bytes.length < 2_000_000);
        await writeFile(resolve(out, 'budget.png'), bytes);
        const dirs = (await readdir(folder)).length;
        await worker.evaluate(() => {
          const original = chrome.tabs.captureVisibleTab;
          globalThis.restoreCapture = () => { chrome.tabs.captureVisibleTab = original; };
          const header = new ArrayBuffer(24);
          const view = new DataView(header);
          view.setUint32(16, 5000);
          view.setUint32(20, 5001);
          chrome.tabs.captureVisibleTab = async () => 'data:image/png;base64,' + btoa(String.fromCharCode(...new Uint8Array(header)));
        });
        await button('另存').click();
        await host.getByText('截图像素内存预计超过 100 MB', { exact: false }).waitFor();
        await worker.evaluate(() => globalThis.restoreCapture());
        assert.equal((await readdir(folder)).length, dirs);
        await cdp.send('Emulation.clearDeviceMetricsOverride');
        await button('退出标注').click();
        return { raw, output: { width: image.width, height: image.height, bytes: bytes.length } };
      });
    }
    if (!['02', '03', '04', '05', '06'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('relationship measurement, cached hover, Esc, stale target and shared numbering', async () => {
        await page.goto(origin + '/relation');
        await page.evaluate(() => {
          const [a, b] = document.querySelectorAll('.card');
          a.id = 'card-a';
          b.id = 'card-b';
        });
        await inject();
        await button('关系').click();
        await move('#card-a', true);
        await move('#card-a', true);
        assert.equal(await host.getByRole('textbox').count(), 0);
        await pressEscape();
        assert.equal(await button('关系').getAttribute('aria-pressed'), 'true');
        await pressEscape();
        await host.locator('button[aria-label="选择"][aria-pressed="true"]').waitFor();
        await button('关系').click();
        await move('#card-a', true);
        const tab = await worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, page.url());
        await worker.evaluate(async tabId => {
          await chrome.scripting.executeScript({ target: { tabId }, func: () => {
            const bounds = Element.prototype.getBoundingClientRect;
            globalThis.pickCount = 0;
            Element.prototype.getBoundingClientRect = function () {
              if (this.id === 'card-b') globalThis.pickCount++;
              return bounds.call(this);
            };
          }});
        }, tab);
        const r = await page.locator('#card-b').boundingBox();
        for (let step = 0; step < 100; step++) await page.mouse.move(r.x + 20 + step, r.y + 25);
        await page.screenshot({ path: resolve(out, 'relationship-preview.png') });
        const reads = await worker.evaluate(async tabId => (await chrome.scripting.executeScript({
          target: { tabId }, func: () => globalThis.pickCount,
        }))[0].result, tab);
        assert.ok(reads >= 1 && reads <= 3, `same-target reads: ${reads}`);
        await move('#card-b', true);
        await note('Reduce the card gap');
        await button('编号').click();
        await move('#card-b', true);
        await note('Keep this card');
        const saveJSON = async () => {
          await button('另存').click();
          await host.getByText('已另存 ZIP').waitFor();
          const base = resolve(downloads, 'AnnoToAI');
          const folder = (await readdir(base)).sort().at(-1);
          return JSON.parse(execFileSync('unzip', ['-p', resolve(base, folder, 'pack.zip'), 'changes.json'], { encoding: 'utf8' }));
        };
        const normal = await saveJSON();
        assert.deepEqual(normal.items.map(item => item.n), [1, 2]);
        assert.equal(normal.items[0].relation.axis, 'horizontal');
        assert.ok(Math.abs(normal.items[0].relation.gap.x - 24) <= 1);
        await page.locator('#card-a').evaluate(element => element.remove());
        const stale = await saveJSON();
        assert.equal(stale.items[0].relation.stale, true);
        assert.deepEqual(stale.items[0].a.rect, normal.items[0].a.rect);
        await button('本页标注列表').click();
        await button('删除 Reduce the card gap').click();
        assert.match(await host.getByText('Keep this card', { exact: false }).first().innerText(), /^①/);
        await button('退出标注').click();
        return { sameTargetMoves: 100, sameTargetRectReads: reads, gapCssPx: normal.items[0].relation.gap.x };
      });
    }
    if (!['02', '03', '04', '05', '06', '07'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('active navigation resumes, URL drafts restore, and copy-all pastes one current-page PNG', async () => {
        await worker.evaluate(() => chrome.storage.local.get(null).then(data => chrome.storage.local.remove(Object.keys(data).filter(key => key.startsWith('draft:')))));
        await page.goto(origin + '/a');
        await inject();
        await button('编号').click();
        await move('.card', true);
        await note('First page draft');
        await page.goto(origin + '/b');
        await button('编号').click();
        await move('.card', true);
        await note('Second page draft');
        await page.evaluate(() => history.pushState({}, '', '/virtual'));
        await button('本页标注列表').click();
        await host.getByText('本页还没有标注。').waitFor();
        await page.evaluate(() => history.back());
        await button('本页标注列表').click();
        await host.getByText('Second page draft', { exact: false }).first().waitFor();
        await page.goto(origin + '/a');
        await button('本页标注列表').click();
        await host.getByText('First page draft', { exact: false }).first().waitFor();
        await pressEscape();
        const inactive = await context.newPage();
        await inactive.goto(origin + '/untouched', { waitUntil: 'domcontentloaded' });
        assert.equal(await inactive.locator('#annotoai').count(), 0);
        await inactive.close();
        await page.bringToFront();
        await worker.evaluate(() => {
          const original = chrome.tabs.captureVisibleTab;
          globalThis.copyCaptures = 0;
          globalThis.restoreCapture = () => { chrome.tabs.captureVisibleTab = original; };
          chrome.tabs.captureVisibleTab = (...args) => { globalThis.copyCaptures++; return original(...args); };
        });
        await button('复制全部').click();
        await host.getByText('已复制图片和文字').waitFor();
        const calls = await worker.evaluate(() => { globalThis.restoreCapture(); return globalThis.copyCaptures; });
        assert.equal(calls, 1);
        await button('退出标注').click();
        const items = await paste();
        assert.equal(items.filter(item => item.type === 'image/png').length, 1);
        const text = items.find(item => item.type === 'text/plain').text;
        assert.match(text, /## 1\.[\s\S]*① First page draft[\s\S]*## 2\.[\s\S]*① Second page draft/);
        assert.match(text, /其余页面的截图需逐页/);
        assert.ok(text.includes(`随附截图来自 ${origin}/a`));
        const urls = await worker.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter(key => key.startsWith('draft:')));
        assert.equal(urls.length, 2);
        await writeFile(resolve(out, 'copy-all.md'), text);
        return { drafts: urls.length, captures: calls, pastedBytes: Buffer.byteLength(text) };
      });
    }
    if (!['02', '03', '04', '05', '06', '07', '08'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('paths paste as absolute on-disk directory and ZIP filename after completion', async () => {
        await page.goto(origin + '/a');
        await inject();
        await button('设置').click();
        await host.getByRole('checkbox', { name: '另存后复制路径' }).check();
        const paths = [];
        for (const [radio, suffix] of [['散文件', '/changes.json'], ['ZIP', '']]) {
          await host.getByRole('radio', { name: radio }).click();
          await pressEscape();
          await button('另存').click();
          await host.getByText('已复制绝对路径', { exact: false }).waitFor({ timeout: 12000 });
          await button('退出标注').click();
          const data = await paste();
          const path = data.find(item => item.type === 'text/plain').text;
          assert.ok(path.startsWith(downloads), path);
          assert.equal(path.endsWith('/pack.zip'), radio === 'ZIP');
          assert.ok((await readFile(path + suffix)).length > 100);
          paths.push(path);
          await inject();
          await button('设置').click();
        }
        await host.getByRole('checkbox', { name: '另存后复制路径' }).uncheck();
        await pressEscape();
        return paths;
      });
      await check('after-copy none, matching tab, unknown App scheme and configured shortcut dispatch', async () => {
        const other = await context.newPage();
        await other.goto(origin + '/receiver', { waitUntil: 'domcontentloaded' });
        const settings = host.getByRole('combobox', { name: '复制后动作' });
        const pickAction = async (action, target, label) => {
          await page.bringToFront();
          await button('设置').click();
          await settings.selectOption(action);
          if (label) await host.getByRole('textbox', { name: label }).fill(target);
          await pressEscape();
        };
        const active = () => worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].url);
        await page.bringToFront();
        const pagesBefore = context.pages().length;
        await button('复制本页').click();
        await host.getByText('已复制图片和文字').waitFor();
        assert.equal(await active(), page.url());
        assert.equal(context.pages().length, pagesBefore);
        await pickAction('tab', origin + '/receiver', '标签页 URL 或匹配模式');
        await button('复制本页').click();
        await poll(async () => await active() === other.url());
        await pickAction('scheme', 'annotoai-test-no-handler://verify', 'App 协议地址');
        await button('复制本页').click();
        await host.getByText('已复制图片和文字').waitFor();
        assert.equal(await active(), page.url());
        assert.equal(context.pages().length, pagesBefore);
        await pickAction('shortcuts', 'shortcuts://run-shortcut?name=AnnoToAI%20Fixture', '快捷指令 URL');
        await worker.evaluate(() => {
          const original = chrome.tabs.update;
          globalThis.restoreTabs = () => { chrome.tabs.update = original; };
          globalThis.requestedShortcut = null;
          chrome.tabs.update = (id, change) => {
            if (change.url?.startsWith('shortcuts:')) {
              globalThis.requestedShortcut = change.url;
              return Promise.resolve({ id });
            }
            return original(id, change);
          };
        });
        await button('复制本页').click();
        const requested = await poll(() => worker.evaluate(() => globalThis.requestedShortcut));
        await worker.evaluate(() => globalThis.restoreTabs());
        assert.equal(requested, 'shortcuts://run-shortcut?name=AnnoToAI%20Fixture');
        await pickAction('none');
        await other.close();
        await button('退出标注').click();
        return { shortcuts: 'API dispatch observed, system shortcut not run' };
      });
    }
    if (!['02', '03', '04', '05', '06', '07', '08', '09'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('multi-page save lists missing and outdated shots, then preserves the same four entries in files and ZIP', async () => {
        await page.goto(origin + '/a');
        await inject();
        await button('本页标注列表').click();
        const base = resolve(downloads, 'AnnoToAI');
        const count = (await readdir(base)).length;
        await button('另存全部').click();
        const missing = host.getByRole('region', { name: '待补拍页面' });
        await missing.waitFor();
        assert.equal(await missing.getByText('尚未采集', { exact: false }).count(), 2);
        assert.equal((await readdir(base)).length, count);
        await pressEscape();
        await button('本页标注列表').click();
        await button('采集本页截图').click();
        await host.getByText('已采集本页截图', { exact: true }).waitFor();
        await page.goto(origin + '/b');
        await button('本页标注列表').click();
        await button('采集本页截图').click();
        await host.getByText('已采集本页截图', { exact: true }).waitFor();
        await button('选择').click();
        await page.mouse.dblclick(60, 150);
        await note('Second page revised');
        await button('本页标注列表').click();
        await button('另存全部').click();
        await missing.waitFor();
        assert.equal(await missing.getByRole('link', { name: 'Page B' }).count(), 1);
        assert.equal(await missing.getByRole('link', { name: 'Page A' }).count(), 0);
        assert.match(await missing.innerText(), /草稿已更新/);
        assert.equal((await readdir(base)).length, count);
        await page.screenshot({ path: resolve(out, 'needs-recapture.png') });
        await pressEscape();
        await button('本页标注列表').click();
        await button('采集本页截图').click();
        await host.getByText('已采集本页截图', { exact: true }).waitFor();
        await button('设置').click();
        await host.getByRole('checkbox', { name: '另存后复制路径' }).check();
        const exported = [];
        for (const [name, feedback] of [['散文件', '已另存散文件'], ['ZIP', '已另存 ZIP']]) {
          await host.getByRole('radio', { name }).click();
          await button('本页标注列表').click();
          await button('另存全部').click();
          await host.getByText(feedback + '，已复制绝对路径', { exact: true }).waitFor();
          await button('退出标注').click();
          const payload = await paste();
          const path = payload.find(item => item.type === 'text/plain').text;
          assert.ok(path.startsWith(base + '/'));
          exported.push(path);
          await inject();
          await button('设置').click();
        }
        const [loose, zip] = exported;
        const names = (await readdir(loose)).sort();
        assert.deepEqual(names, ['changes.json', 'changes.md', 'shot-01-a.png', 'shot-02-b.png']);
        assert.match(execFileSync('unzip', ['-t', zip], { encoding: 'utf8' }), /No errors detected/);
        assert.deepEqual(execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n').sort(), names);
        const contents = new Map();
        for (const name of names) {
          const files = await readFile(resolve(loose, name));
          assert.ok(execFileSync('unzip', ['-p', zip, name], { maxBuffer: 2_100_000 }).equals(files), name);
          contents.set(name, files);
        }
        const data = JSON.parse(contents.get('changes.json'));
        assert.deepEqual(data.pages.map(item => [item.page.title, item.image, item.items[0].n, item.items[0].note]), [
          ['Page A', 'shot-01-a.png', 1, 'First page draft'], ['Page B', 'shot-02-b.png', 1, 'Second page revised'],
        ]);
        const text = contents.get('changes.md').toString();
        assert.match(text, /## 1\. Page A[\s\S]*shot-01-a\.png[\s\S]*## 2\. Page B[\s\S]*shot-02-b\.png/);
        const bg = name => {
          const raster = PNG.sync.read(contents.get(name));
          const index = (raster.width + raster.width - 50) * 4 + raster.width * 4 * 300;
          return [...raster.data.subarray(index, index + 3)];
        };
        assert.deepEqual(bg('shot-01-a.png'), [245, 248, 252]);
        assert.deepEqual(bg('shot-02-b.png'), [246, 250, 240]);
        await page.screenshot({ path: resolve(out, 'multi-save.png') });
        await button('退出标注').click();
        return { entries: names, files: loose, zip, imagesByteEqual: true };
      });
    }
    if (process.env.ANNOTOAI_STAGE === undefined) {
      await check('permission warnings include every website and downloads', async () => {
        const warnings = await worker.evaluate(() => chrome.management.getPermissionWarningsByManifest(JSON.stringify(chrome.runtime.getManifest())));
        assert.ok(warnings.some(item => /all (?:websites|sites)|所有网站/i.test(item)), JSON.stringify(warnings));
        assert.ok(warnings.some(item => /downloads|下载/i.test(item)), JSON.stringify(warnings));
        return warnings;
      });
      await check('active session leaves Chromium internal pages without an overlay', async () => {
        await page.goto(origin + '/restrictions');
        await inject();
        await host.getByRole('toolbar').waitFor();
        await page.goto('chrome://version');
        assert.equal(await host.count(), 0);
        assert.deepEqual(errors, []);
        await page.goto(origin + '/restrictions');
        await button('退出标注').click();
      });
      await check('cross-origin iframe is anchored as an outer frame', async () => {
        await page.goto(origin + '/iframe');
        await page.frameLocator('iframe').getByRole('button', { name: 'Frame button' }).waitFor();
        await inject();
        await button('编号').click();
        await move('iframe', true);
        await note('Only the frame');
        await button('复制本页').click();
        await host.getByText('已复制图片和文字', { exact: true }).waitFor();
        await button('退出标注').click();
        const items = await paste();
        const text = items.find(item => item.type === 'text/plain').text;
        assert.match(text, /Only the frame[\s\S]*Element: .*iframe[\s\S]*Selector: `iframe`/);
      });
      await check('rapid edits persist only their latest URL revision and selection does not add undo entries', async () => {
        await page.goto(origin + '/edit-race');
        await inject();
        const tab = await worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, page.url());
        await worker.evaluate(async tabId => {
          await chrome.scripting.executeScript({ target: { tabId }, func: () => {
            const original = chrome.storage.local.set;
            let first = true;
            chrome.storage.local.set = async function (change) {
              if (first && Object.keys(change).some(key => key.startsWith('draft:'))) {
                first = false;
                await new Promise(resolve => setTimeout(resolve, 1200));
              }
              return original.call(chrome.storage.local, change);
            };
          }});
        }, tab);
        await button('文字').click();
        await page.mouse.click(70, 420);
        await note('First revision');
        await button('选择').click();
        await page.mouse.dblclick(90, 420);
        await note('Latest revision');
        await button('设置').click();
        const pathSetting = host.getByRole('checkbox', { name: '另存后复制路径' });
        if (await pathSetting.isChecked()) await pathSetting.uncheck();
        await pressEscape();
        const draft = await poll(() => worker.evaluate(async url => {
          const key = 'draft:' + url;
          const { [key]: draft } = await chrome.storage.local.get(key);
          return draft?.items[0].note === 'Latest revision' ? draft : null;
        }, page.url()));
        const nodes = () => host.evaluate(node => node.shadowRoot.querySelectorAll('*').length);
        const baseline = await nodes();
        for (let iteration = 0; iteration < 100; iteration++) {
          await page.mouse.click(90, 420);
          await pressEscape();
        }
        assert.equal(await nodes(), baseline);
        await button('撤销').click();
        await button('本页标注列表').click();
        await host.getByText('First revision', { exact: true }).waitFor();
        await button('重做').click();
        await host.getByText('Latest revision', { exact: true }).waitFor();
        await button('退出标注').click();
        return { nodeCount: baseline, selectionCycles: 100, restored: draft.items[0].note };
      });
      await check('toolbar and settings fit all blueprint widths and browser zoom is measured', async () => {
        await page.goto(origin + '/responsive');
        await inject();
        const cdp = await context.newCDPSession(page);
        const observations = [];
        for (const width of [1600, 1440, 1280, 1024, 900, 820, 760, 700]) {
          await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false });
          await page.waitForFunction(expected => innerWidth === expected, width);
          await button('设置').click();
          const bounds = await host.getByRole('toolbar').boundingBox();
          const settingsBounds = await host.getByRole('region', { name: '设置' }).boundingBox();
          const css = await button('复制本页').locator('span').evaluate(node => getComputedStyle(node).display);
          assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width);
          assert.ok(settingsBounds.x >= 0 && settingsBounds.x + settingsBounds.width <= width);
          assert.equal(css === 'none', width <= 900);
          observations.push({ width, toolbar: Math.round(bounds.width), actionText: css !== 'none' });
          if (width === 700) await page.screenshot({ path: resolve(out, 'toolbar-700.png') });
          await pressEscape();
        }
        await cdp.send('Emulation.clearDeviceMetricsOverride');
        await worker.evaluate(async url => {
          const [tab] = await chrome.tabs.query({ url });
          await chrome.tabs.setZoom(tab.id, 1.25);
        }, page.url());
        await button('编号').click();
        await move('.card', true);
        await note('125% anchored');
        await button('设置').click();
        await host.getByRole('radio', { name: 'ZIP' }).click();
        const pathSetting = host.getByRole('checkbox', { name: '另存后复制路径' });
        if (await pathSetting.isChecked()) await pathSetting.uncheck();
        await pressEscape();
        await button('另存').click();
        await host.getByText('已另存 ZIP', { exact: true }).waitFor();
        const folder = resolve(downloads, 'AnnoToAI');
        const latest = (await readdir(folder)).sort().at(-1);
        const zip = resolve(folder, latest, 'pack.zip');
        const data = JSON.parse(execFileSync('unzip', ['-p', zip, 'changes.json'], { encoding: 'utf8' }));
        const png = PNG.sync.read(execFileSync('unzip', ['-p', zip, 'shot.png'], { maxBuffer: 2_100_000 }));
        assert.equal(data.env.zoom, 1.25);
        assert.equal(data.items[0].target.rect.w, 150);
        const { x, y, h } = data.items[0].target.rect;
        const left = Math.round(x * png.width / data.env.viewport.width);
        const middle = Math.round((y + h / 2) * png.height / data.env.viewport.height);
        const red = (row, col) => {
          const offset = (row * png.width + col) * 4;
          return png.data[offset] > 190 && png.data[offset + 1] < 130 && png.data[offset + 2] < 140;
        };
        assert.ok([-3, -2, -1, 0, 1, 2, 3].some(delta => red(middle, left + delta)));
        await worker.evaluate(async url => {
          const [tab] = await chrome.tabs.query({ url });
          await chrome.tabs.setZoom(tab.id, 1);
        }, page.url());
        await button('退出标注').click();
        return { widths: observations, zoom: data.env.zoom, targetWidth: data.items[0].target.rect.w };
      });
      await check('active-tab switch discards the pending capture and restores the toolbar', async () => {
        await page.goto(origin + '/switch');
        await inject();
        const other = await context.newPage();
        await other.goto(origin + '/other', { waitUntil: 'domcontentloaded' });
        await page.bringToFront();
        await worker.evaluate(() => {
          const original = chrome.tabs.captureVisibleTab;
          globalThis.captureStarted = false;
          globalThis.restoreCapture = () => { chrome.tabs.captureVisibleTab = original; };
          chrome.tabs.captureVisibleTab = async (...args) => {
            globalThis.captureStarted = true;
            await new Promise(resolve => setTimeout(resolve, 1250));
            return original(...args);
          };
        });
        await button('复制本页').click();
        await poll(() => worker.evaluate(() => globalThis.captureStarted));
        await other.bringToFront();
        await delay(1400);
        await page.bringToFront();
        await host.getByText('截图已取消', { exact: false }).waitFor();
        assert.equal(await button('复制本页').isEnabled(), true);
        await worker.evaluate(() => globalThis.restoreCapture());
        await other.close();
        await button('退出标注').click();
      });
    }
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
  if (process.env.ANNOTOAI_LIVE_WEB_STORE === '1') {
    await check('live Chrome Web Store stays without an overlay', async () => {
      const url = 'https://chromewebstore.google.com/';
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      assert.ok(page.url().startsWith(url));
      assert.equal(await host.count(), 0);
      assert.deepEqual(errors, []);
      return { url: page.url(), title: await page.title() };
    });
  }

} catch (error) {
  console.error(chromeErrors);
  throw error;
} finally {
  await writeFile(resolve(out, 'results.json'), JSON.stringify(reports, null, 2));
  console.log('Evidence:', out);
  server.close();
  await stopChromium();
}
