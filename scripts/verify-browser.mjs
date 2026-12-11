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
const dist = resolve(process.env.ANNOTOAI_DIST || 'dist');
const headed = process.env.ANNOTOAI_HEADED === '1' || process.env.ANNOTOAI_NATIVE === '1';
const native = process.env.ANNOTOAI_NATIVE === '1';
const locale = process.env.ANNOTOAI_LOCALE || 'zh-CN';
const certPath = resolve(profile, 'fixture.crt');
const keyPath = resolve(profile, 'fixture.key');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
  '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost', '-keyout', keyPath, '-out', certPath],
{ stdio: 'ignore' });
const cert = await readFile(certPath);
const key = await readFile(keyPath);
const spki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ format: 'der', type: 'spki' })).digest('base64');
const server = createServer({ cert, key }, (request, response) => {
  if (request.url === '/editor-keyboard') response.setHeader('Content-Security-Policy', "frame-src 'none'");
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (request.url === '/frame') return response.end('<title>Cross origin frame</title><button>Frame button</button>');
  const titles = {
    '/a': 'Page A', '/b': 'Page B', '/c': 'Page C', '/iframe': 'Frame host',
    '/responsive': 'Responsive host', '/switch': 'Switch host',
    '/layout-a': 'Layout fixture A', '/layout-b': 'Layout fixture B',
    '/comment-editor': 'Comment editor host', '/comment-sidebar': 'Comment sidebar host',
  };
  const page = titles[request.url] ?? 'AnnoToAI Fixture';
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
    `--lang=${locale}`,
    `--ignore-certificate-errors-spki-list=${spki}`,
    ...(native ? ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] : []),
    '--disable-background-networking', '--disable-component-update', '--no-proxy-server',
    ...(!windowed ? ['--headless=new', '--force-device-scale-factor=2'] : []),
    ...(installByFlag ? [`--load-extension=${dist}`] : []),
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    '--window-size=1460,1070', ...(process.platform === 'darwin' ? ['-AppleLanguages', `(${locale})`] : ['about:blank']),
  ], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, LANGUAGE: locale.replace('-', '_') } });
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
  const inject = (target = page) => worker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({ url });
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'activate' }, { frameId: 0 });
    } catch {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      await chrome.tabs.sendMessage(tab.id, { type: 'activate' }, { frameId: 0 });
    }
  }, target.url());
  const nativeAction = () => promisify(execFile)('swift', ['scripts/browser-action.swift', String(chrome.pid)], { timeout: 20000 });
  const nativeShortcut = () => promisify(execFile)('osascript', ['scripts/browser-shortcut.applescript', String(chrome.pid)], { timeout: 10000 });
  const editorFrame = host.frameLocator('.editor-frame');
  const annotationCount = host.getByRole('button', { name: /^标注清单 · / });
  const pressEscape = () => page.keyboard.press('Escape');
  const chooseSetting = async (trigger, key) => {
    const list = trigger.page().locator('#annotoai').locator('[id=' + JSON.stringify(await trigger.getAttribute('aria-controls')) + ']');
    await trigger.click();
    await list.locator('[id$=' + JSON.stringify('-' + key) + ']').click();
    await list.waitFor({ state: 'hidden' });
  };
  if (locale !== 'zh-CN') {
    await check('browser language localizes toolbar, editor, settings, export and about', async () => {
      const language = await worker.evaluate(() => chrome.i18n.getUILanguage());
      const english = locale.startsWith('en');
      assert.ok(english ? language.startsWith('en') : /^zh[-_]TW$/i.test(language), language);
      await page.evaluate(() => { document.documentElement.lang = 'ja'; });
      await inject();
      const button = name => host.getByRole('button', { name, exact: true });
      const toolbar = host.getByRole('toolbar', { name: english ? 'AnnoToAI annotation tools' : 'AnnoToAI 標註工具' });
      await toolbar.waitFor();
      await button(english ? 'Click' : '點擊').waitFor();
      const settings = button(english ? 'Settings' : '設定');
      await settings.click();
      await host.getByRole('combobox', { name: english ? 'Toolbar position' : '工具列位置' }).waitFor();
      const defaultTool = host.getByRole('combobox', { name: english ? 'Default annotation tool' : '預設標註工具' });
      assert.equal(await defaultTool.innerText(), english ? 'Numbered callout' : '編號');
      await defaultTool.click();
      assert.deepEqual(await host.getByRole('option').allTextContents(),
        english ? ['Numbered callout', 'Click', 'Text'] : ['編號', '點擊', '文字']);
      await pressEscape();
      await poll(async () => await defaultTool.getAttribute('aria-expanded') === 'false');
      await button(english ? 'Clear comment history' : '清除評論歷史').click();
      await host.getByText(english ? 'Comment history cleared' : '評論歷史已清除', { exact: true }).waitFor();
      const aboutPanel = host.locator('.settings-about');
      await aboutPanel.getByText(english ? 'Show AI exactly where.' : '就這裡，標給 AI 看。').waitFor();
      await poll(() => aboutPanel.locator('picture img').evaluate(img => img.naturalWidth));
      await pressEscape();
      const callout = button(english ? 'Numbered callout' : '編號');
      await callout.hover();
      await host.getByRole('tooltip').filter({ hasText: english ? 'Alt-click' : '自由放置' }).waitFor();
      await callout.click();
      const card = await page.locator('.card').first().boundingBox();
      await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);
      await editorFrame.getByRole('textbox', { name: english ? 'Comment (optional)' : '評論（可選）' }).fill('Example note');
      await editorFrame.getByRole('button', { name: english ? 'Confirm' : '確認', exact: true }).click();
      await button(english ? 'Annotation list · This page: 1 · Total: 1' : '標註清單 · 本頁 1 則 · 總計 1 則').click();
      const list = host.getByRole('complementary', { name: english ? 'Annotation list' : '標註清單' });
      await list.getByRole('checkbox', { name: english ? 'Select all pages' : '全選頁面' }).waitFor();
      await button(english ? 'Clear all annotations' : '清除全部標註').click();
      await list.getByText(english ? 'Clear the selected annotations? This affects 1 page(s) and 1 annotation(s).' : '清除這 1 個頁面的 1 則標註？', { exact: true }).waitFor();
      await button(english ? 'Cancel' : '取消').click();
      await button(english ? 'Export with screenshots' : '匯出圖文').click();
      await host.getByText(english ? 'Separate files saved' : '已另存散檔案', { exact: true }).waitFor();
      const [saved] = await readdir(resolve(downloads, 'AnnoToAI'));
      const text = await readFile(resolve(downloads, 'AnnoToAI', saved, 'changes.md'), 'utf8');
      assert.equal(text.split('\n', 1)[0], english ? '# Web annotations' : '# 網頁標註');
      assert.match(text, /① Example note/);
      await page.screenshot({ path: resolve(out, 'toolbar-localized.png') });
      const about = await context.newPage();
      try {
        await about.goto(`chrome-extension://${id}/about.html`);
        await about.getByRole('link', { name: english ? 'GitHub source' : 'GitHub 原始碼' }).waitFor();
        assert.equal(await about.locator('html').getAttribute('lang'), english ? 'en' : 'zh-TW');
      } finally {
        await about.close();
      }
      assert.deepEqual(errors, []);
      return { language };
    });
  } else {
  if (headed) {
    await check('browser appearance updates the toolbar theme without an active overlay', async () => {
      await poll(() => worker.evaluate(async () =>
        (await chrome.storage.session.get('toolbar-theme-probe'))['toolbar-theme-probe']));
      const appearance = await context.newPage();
      try {
        await appearance.goto('chrome://settings/appearance');
        const mode = appearance.locator('#colorSchemeModeSelect');
        for (const [value, dark] of [['1', false], ['2', true], ['1', false]]) {
          await mode.selectOption(value);
          await page.bringToFront();
          await poll(async () => (await worker.evaluate(async () =>
            (await chrome.storage.session.get('toolbar-dark'))['toolbar-dark'])) === dark);
        }
      } finally {
        await appearance.close();
        await page.bringToFront();
      }
    });
  }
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
    await check('default annotation tool applies to new sessions and survives navigation', async () => {
      const button = name => host.getByRole('button', { name, exact: true });
      const selected = name => host.getByRole('button', { name, exact: true, pressed: true }).waitFor();
      const preference = host.getByRole('combobox', { name: '默认标注工具' });
      const pickDefault = async value => {
        await button('设置').click();
        await chooseSetting(preference, value);
        await poll(() => worker.evaluate(async expected =>
          (await chrome.storage.local.get('settings')).settings.defaultTool === expected, value));
        await pressEscape();
      };
      const openEditor = async name => {
        const card = await page.locator('.card').first().boundingBox();
        const input = editorFrame.getByRole('textbox', { name, exact: true });
        await poll(async () => {
          if (await input.isVisible()) return true;
          await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);
          return false;
        });
        await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
      };

      await worker.evaluate(() => chrome.storage.local.set({ settings: { format: 'files' } }));
      await page.goto(origin + '/tool-default');
      await nativeAction();
      await selected('编号');
      await openEditor('评论（可选）');
      await pickDefault('click');
      await selected('编号');
      await nativeAction();
      await host.waitFor({ state: 'detached' });

      await nativeShortcut();
      await selected('点击');
      await page.getByRole('button', { name: 'Host button' }).click();
      await page.getByRole('button', { name: 'Clicked' }).waitFor();
      await button('设置').click();
      assert.equal(await preference.innerText(), '点击');
      await pressEscape();
      await pickDefault('text');
      await selected('点击');
      await page.goto(origin + '/tool-default-navigation');
      await selected('点击');
      await pressEscape();
      await host.waitFor({ state: 'detached' });

      await page.goto(origin + '/tool-default-text');
      await nativeAction();
      await selected('文字');
      await openEditor('评论');
      await button('箭头').click();
      await page.reload();
      await selected('箭头');
      await pressEscape();
      await selected('编号');
      await pickDefault('callout');
      await pressEscape();
      await host.waitFor({ state: 'detached' });

      await nativeShortcut();
      await selected('编号');
      await openEditor('评论（可选）');
      await nativeAction();
      await host.waitFor({ state: 'detached' });
      await worker.evaluate(() => chrome.storage.local.remove('settings'));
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
    await host.getByRole('button', { name: '编号' }).focus();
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
  await check('toolbar tooltips and inline about work alongside the browser action state', async () => {
    await page.goto(origin + '/about-entry');
    const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
    const tabId = await worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, page.url());
    await worker.evaluate(() => {
      const setIcon = chrome.action.setIcon.bind(chrome.action);
      const applied = new Map();
      chrome.action.setIcon = async details => {
        await setIcon(details);
        applied.set(details.tabId, details.path);
      };
      globalThis.readToolbarIcon = tabId => applied.get(tabId);
      globalThis.restoreToolbarIcon = () => { chrome.action.setIcon = setIcon; };
    });
    const settings = host.getByRole('button', { name: '设置', exact: true });
    const toolbar = host.getByRole('toolbar');
    const brand = host.locator('.toolbar-brand');
    const logo = brand.locator('img');
    const currentIcon = () => logo.evaluate(img => img.currentSrc);
    const foldedBackground = () => brand.evaluate(node => getComputedStyle(node).backgroundColor);
    const settingsPanel = host.getByRole('complementary', { name: '设置' });
    const about = settingsPanel.locator('.settings-about');
    const position = settingsPanel.getByRole('combobox', { name: '工具栏位置' });
    const iconPath = async (theme, state) => poll(() => worker.evaluate(async ({ tabId, theme, state }) => {
      const path = globalThis.readToolbarIcon(tabId);
      return path?.[16] === `icons/${theme}/${state}-16.png` && path[32] === `icons/${theme}/${state}-32.png`;
    }, { tabId, theme, state }));
    try {
      await page.emulateMedia({ colorScheme: 'light' });
      await poll(async () => (await worker.evaluate(async () =>
        (await chrome.storage.session.get('toolbar-dark'))['toolbar-dark'])) === false);
      await inject();
      await iconPath('light', 'active');
      assert.equal(await worker.evaluate(tabId => chrome.action.getTitle({ tabId }), tabId), 'AnnoToAI · 退出标注');
      const buttons = [
        ['移动工具栏', '拖动手柄'], ['收起工具栏', '收起工具栏'], ['点击', '正常操作网页'], ['矩形', '拖动框出'],
        ['箭头', '从起点拖到'], ['编号', '添加编号'], ['文字', '添加不带编号的评论'], ['关系', '测量关系'],
        ['撤销', '撤销上一步'], ['重做', '恢复撤销'], ['标注清单 · 本页 0 条 · 总计 0 条', '本页 0 条 · 总计 0 条'],
        ['设置', '调整工具栏位置'], ['退出标注', '草稿保留'], ['移动工具栏', '拖动手柄'],
      ];
      assert.deepEqual(await toolbar.getByRole('button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))),
        buttons.map(([name]) => name));
      for (const [index, [name, hint]] of buttons.entries()) {
        const target = toolbar.getByRole('button', { name, exact: true });
        const bounds = await (index === buttons.length - 1 ? target.last() : target.first()).boundingBox();
        await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        await host.locator('.toolbar-tip').filter({ hasText: hint }).waitFor();
      }
      await page.mouse.move(500, 400);
      const measure = toolbar.getByRole('button', { name: '关系' });
      assert.equal(await measure.locator('svg.lucide-ruler').count(), 1);
      await measure.focus();
      await host.getByRole('tooltip').filter({ hasText: '测量关系' }).waitFor();
      await page.screenshot({ path: resolve(out, 'toolbar-tooltip.png') });
      const closedColor = await settings.evaluate(node => getComputedStyle(node).color);
      await settings.click();
      assert.equal(await settings.getAttribute('aria-expanded'), 'true');
      assert.notEqual(await settings.evaluate(node => getComputedStyle(node).color), closedColor);
      assert.equal(await settings.evaluate(node => getComputedStyle(node).borderTopColor), 'rgb(79, 70, 229)');
      const pageCount = context.pages().length;
      await about.getByText(`v${manifest.version}`, { exact: true }).waitFor();
      assert.equal(await about.evaluate(node => node === node.parentElement.firstElementChild), true);
      await about.getByText('就这儿，标给 AI 看。', { exact: true }).waitFor();
      await poll(() => about.locator('picture img').evaluate(img => img.naturalWidth));
      assert.equal(context.pages().length, pageCount);
      assert.equal(await settings.getAttribute('aria-expanded'), 'true');
      const sourceLink = about.getByRole('link', { name: 'GitHub 源码' });
      assert.equal(await sourceLink.getAttribute('href'), manifest.homepage_url);
      const issueLink = about.getByRole('link', { name: '反馈问题' });
      assert.equal(await issueLink.getAttribute('href'), `${manifest.homepage_url}/issues`);
      assert.deepEqual(await Promise.all([sourceLink.innerText(), issueLink.innerText()]), ['', '']);
      assert.equal((await sourceLink.boundingBox()).y, (await issueLink.boundingBox()).y);
      await page.screenshot({ path: resolve(out, 'toolbar-about.png') });
      await sourceLink.focus();
      await pressEscape();
      await about.waitFor({ state: 'detached' });
      assert.equal(await settings.getAttribute('aria-expanded'), 'false');
      assert.equal(await settings.evaluate(node => node.getRootNode().activeElement === node), true);
      await settings.click();
      await about.waitFor();
      await page.mouse.click(500, 400);
      await about.waitFor({ state: 'detached' });
      await settings.click();
      await position.press('ArrowDown');
      await host.getByRole('option', { name: '页面顶部', exact: true }).waitFor();
      await pressEscape();
      await poll(async () => await position.getAttribute('aria-expanded') === 'false');
      await position.press('ArrowDown');
      await position.press('Enter');
      assert.equal(await position.innerText(), '页面顶部');
      const topOption = host.getByRole('option', { name: '页面顶部', exact: true });
      await position.click();
      await topOption.waitFor();
      const cdp = await context.newCDPSession(page);
      try {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 420, deviceScaleFactor: 2, mobile: false });
        await page.waitForFunction(() => innerWidth === 360);
        await topOption.waitFor({ state: 'hidden' });
        assert.equal(await position.getAttribute('aria-expanded'), 'false');
        await position.click();
        await topOption.waitFor();
        const body = settingsPanel.locator('.settings-body');
        const scroll = await body.evaluate(node => {
          const start = node.scrollTop;
          node.scrollTop = node.scrollHeight;
          return node.scrollTop - start;
        });
        assert.ok(scroll > 0);
        await topOption.waitFor({ state: 'hidden' });
        assert.equal(await position.getAttribute('aria-expanded'), 'false');
        await body.evaluate(node => { node.scrollTop = 0; });
        await sourceLink.waitFor();
        const bounds = await settingsPanel.boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
        assert.equal(await settingsPanel.locator('.settings-body').evaluate(node => node.scrollWidth <= node.clientWidth), true);
        await page.screenshot({ path: resolve(out, 'toolbar-about-narrow.png') });
      } finally {
        await cdp.send('Emulation.clearDeviceMetricsOverride');
        await cdp.detach();
      }
      await chooseSetting(position, 'bottom');
      const lightToolbar = await toolbar.evaluate(node => getComputedStyle(node).backgroundColor);
      const lightIcon = await currentIcon();
      await page.emulateMedia({ colorScheme: 'dark' });
      await iconPath('dark', 'active');
      await poll(async () => (await settings.evaluate(node => getComputedStyle(node).borderTopColor)) === 'rgb(165, 180, 252)');
      assert.notEqual(await toolbar.evaluate(node => getComputedStyle(node).backgroundColor), lightToolbar);
      const darkIcon = await poll(async () => {
        const icon = await currentIcon();
        return icon && icon !== lightIcon && icon;
      });
      await pressEscape();
      assert.equal(await settings.getAttribute('aria-expanded'), 'false');
      await toolbar.getByRole('button', { name: '收起工具栏' }).click();
      const expand = host.getByRole('button', { name: '展开工具栏' });
      await page.mouse.move(500, 400);
      assert.equal(await foldedBackground(), 'rgb(255, 255, 255)');
      assert.equal(await expand.evaluate(node => getComputedStyle(node).color), 'rgb(34, 42, 57)');
      await poll(async () => (await currentIcon()) === lightIcon);
      await brand.screenshot({ path: resolve(out, 'toolbar-folded-light.png') });
      await page.emulateMedia({ colorScheme: 'light' });
      await poll(async () => (await foldedBackground()) === 'rgb(34, 42, 57)');
      assert.equal(await expand.evaluate(node => getComputedStyle(node).color), 'rgb(255, 255, 255)');
      await poll(async () => (await currentIcon()) === darkIcon);
      await brand.screenshot({ path: resolve(out, 'toolbar-folded-dark.png') });
      await page.emulateMedia({ colorScheme: 'dark' });
      await iconPath('dark', 'active');
      await expand.click();
      await host.getByRole('button', { name: '退出标注' }).click();
      await host.waitFor({ state: 'detached' });
      await iconPath('dark', 'idle');
      assert.equal(await worker.evaluate(tabId => chrome.action.getTitle({ tabId }), tabId), 'AnnoToAI · 标注此页');
      await page.emulateMedia({ colorScheme: 'light' });
      await iconPath('light', 'idle');
    } finally {
      await worker.evaluate(() => globalThis.restoreToolbarIcon());
      await page.emulateMedia({ colorScheme: null });
      await page.goto(origin);
    }
    assert.deepEqual(errors, []);
  });
  if (process.env.ANNOTOAI_STAGE !== '01') {
    const button = name => host.getByRole('button', { name, exact: true });
    const canvas = host.locator('canvas');
    const sidebar = host.getByRole('complementary', { name: '标注清单' });
    const showSidebar = async () => {
      if (!(await sidebar.isVisible())) await annotationCount.click();
      await sidebar.waitFor();
    };
    const hideSidebar = async () => {
      if (await sidebar.isVisible()) await annotationCount.click();
      await sidebar.waitFor({ state: 'hidden' });
    };
    const deliver = async name => {
      await showSidebar();
      await sidebar.getByRole('button', { name, exact: true }).click();
    };
    const exportPages = () => deliver('导出图文');
    const copyText = () => deliver('复制文字');
    const choosePage = title => sidebar.getByRole('checkbox', { name: '选择 ' + title, exact: true });
    const pageGroup = title => sidebar.getByRole('group', { name: title, exact: true });
    const selectOnly = async title => {
      await showSidebar();
      const labels = await sidebar.getByRole('checkbox', { checked: true }).evaluateAll(nodes =>
        nodes.map(node => node.getAttribute('aria-label')));
      for (const label of labels) {
        if (label && label !== '选择 ' + title) await sidebar.getByRole('checkbox', { name: label, exact: true }).uncheck();
      }
      await choosePage(title).check();
    };
    const sidebarGeometry = () => sidebar.evaluate(node => [
      node, node.querySelector('.sidebar-pages'), node.querySelector('.sidebar-footer'),
    ].map(element => ({ bounds: element.getBoundingClientRect().toJSON(), scroll: element.scrollTop })));
    const confirmClear = async title => {
      const trigger = sidebar.getByRole('button', { name: '清空该页标注：' + title, exact: true });
      await trigger.scrollIntoViewIfNeeded();
      const before = await sidebarGeometry();
      await trigger.click();
      const dialog = host.getByRole('dialog', { name: '清空该页标注', exact: true });
      await dialog.waitFor();
      const anchor = await trigger.boundingBox();
      const box = await dialog.boundingBox();
      assert.ok(Math.min(Math.abs(box.y - anchor.y - anchor.height), Math.abs(anchor.y - box.y - box.height)) <= 5);
      assert.deepEqual(await sidebarGeometry(), before);
      await pressEscape();
      await dialog.waitFor({ state: 'hidden' });
      assert.deepEqual(await sidebarGeometry(), before);
      assert.equal(await trigger.evaluate(node => node.getRootNode().activeElement === node), true);
      await trigger.click();
      await dialog.getByRole('button', { name: '确认清空', exact: true }).click();
    };
    const move = async (selector, click = false) => {
      const r = await page.locator(selector).first().boundingBox();
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      if (click) await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    };
    const note = async value => {
      await editorFrame.getByRole('textbox').fill(value);
      await editorFrame.getByRole('button', { name: '确认', exact: true }).click();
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
    await check('drawing, click-through, dark rendering, free point and double Escape', async () => {
      await button('编号').click();
      await move('iframe', true);
      await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
      await draw('矩形', [20, 230], [400, 310]);
      await draw('箭头', [340, 330], [220, 250]);
      await button('编号').click();
      await move('.card', true);
      await note('Move the first card');
      await page.keyboard.down('Alt');
      await page.mouse.click(410, 180);
      await page.keyboard.up('Alt');
      await note('Free point');
      await button('文字').click();
      await page.mouse.click(570, 340);
      await note('Readable text');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.evaluate(() => { document.body.style.background = '#202128'; });
      await page.screenshot({ path: resolve(out, 'annotations.png') });
      const ink = () => canvas.evaluate(c => [...c.getContext('2d').getImageData(20 * devicePixelRatio, 230 * devicePixelRatio, 5, 1).data]);
      const drawn = await ink();
      assert.ok(drawn.some(Boolean));

      const clickTool = button('点击');
      assert.equal(await clickTool.locator('svg.lucide-pointer').count(), 1);
      await clickTool.click();
      assert.equal(await clickTool.getAttribute('aria-pressed'), 'true');
      await button('设置').click();
      await page.getByRole('button', { name: 'Host button' }).click();
      await page.getByRole('button', { name: 'Clicked' }).waitFor();
      await host.getByRole('complementary', { name: '设置' }).waitFor({ state: 'hidden' });
      const input = page.getByRole('textbox', { name: 'Host input' });
      await input.click();
      await input.pressSequentially('can still type');
      assert.equal(await input.inputValue(), 'can still type');
      assert.deepEqual(await ink(), drawn);

      await button('文字').click();
      await page.mouse.click(620, 420);
      await editorFrame.getByRole('textbox').waitFor();
      await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
      await pressEscape();
      await host.locator('button[aria-label="编号"][aria-pressed="true"]').waitFor();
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
      await check('single-page copy pastes only text and never captures or downloads', async () => {
        await inject();
        await worker.evaluate(() => {
          const original = chrome.tabs.captureVisibleTab;
          globalThis.copyCaptures = 0;
          globalThis.restoreCapture = () => { chrome.tabs.captureVisibleTab = original; };
          chrome.tabs.captureVisibleTab = (...args) => { globalThis.copyCaptures++; return original(...args); };
        });
        try {
          await copyText();
          await host.getByText('已复制文字', { exact: true }).waitFor();
          await button('退出标注').click();
          const payload = await paste();
          assert.deepEqual(payload.map(item => item.type), ['text/plain']);
          const [{ text }] = payload;
          assert.equal(text.split('\n', 1)[0], '# 网页标注');
          assert.match(text, /① Move the first card[\s\S]*选择器: .*nth-of-type\(1\)[\s\S]*② Free point/);
          assert.match(text, /Readable text/);
          assert.equal(await worker.evaluate(() => globalThis.copyCaptures), 0);
          assert.deepEqual(await readdir(downloads), []);
          await writeFile(resolve(out, 'pasted.md'), text);
          return { types: payload.map(item => item.type), textBytes: Buffer.byteLength(text) };
        } finally {
          await worker.evaluate(() => globalThis.restoreCapture());
        }
      });
    }
    if (!['02', '03'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('actual disk downloads produce three files and a three-entry ZIP', async () => {
        await inject();
        const base = resolve(downloads, 'AnnoToAI');
        const start = performance.now();
        await exportPages();
        await host.getByText('已另存散文件').waitFor({ timeout: 12000 });
        const looseMs = Math.round(performance.now() - start);
        const [loose] = await readdir(base);
        const files = await readdir(resolve(base, loose));
        assert.deepEqual(files.sort(), ['changes.json', 'changes.md', 'shot.png']);
        const text = await readFile(resolve(base, loose, 'changes.md'), 'utf8');
        assert.equal(text.split('\n', 1)[0], '# 网页标注');
        const json = JSON.parse(await readFile(resolve(base, loose, 'changes.json'), 'utf8'));
        assert.equal(json.items[0].note, 'Move the first card');
        assert.equal(json.items[1].target, null);
        const looseBytes = (await Promise.all(files.map(file => readFile(resolve(base, loose, file))))).reduce((sum, file) => sum + file.length, 0);
        await button('设置').click();
        await chooseSetting(host.getByRole('combobox', { name: '另存形态' }), 'zip');
        await pressEscape();
        const zipStart = performance.now();
        await exportPages();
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
        assert.equal(await host.getByRole('combobox', { name: '另存形态' }).innerText(), 'ZIP');
        return { looseBytes, looseMs, zipBytes: (await readFile(zip)).length, zipMs };
      });
    }
    if (stopDemo) await check('single-page demo recording', stopDemo);
    if (!['02', '03', '04'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('edit text, move, delete, undo, redo, panel exclusivity and theme-aware toolbar count', async () => {
        await page.evaluate(() => scrollTo(0, 0));
        await button('设置').click();
        await showSidebar();
        if (!['05', '06', '07'].includes(process.env.ANNOTOAI_STAGE)) await confirmClear('AnnoToAI Fixture');
        if (await host.getByRole('complementary', { name: '设置' }).isVisible()) await pressEscape();
        await hideSidebar();
        await button('文字').click();
        await page.mouse.click(310, 390);
        await note('Before edit');
        await button('编号').click();
        await page.mouse.dblclick(330, 390);
        await note('Edited note');
        await page.mouse.move(330, 390);
        await page.mouse.down();
        await page.mouse.move(375, 450, { steps: 6 });
        await page.mouse.up();
        await page.mouse.dblclick(375, 450);
        assert.equal(await editorFrame.getByRole('textbox').inputValue(), 'Edited note');
        await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
        await page.keyboard.press('Delete');
        await showSidebar();
        await sidebar.getByText('本页还没有标注。', { exact: true }).waitFor();
        await button('撤销').click();
        await host.getByText('Edited note', { exact: false }).first().waitFor();
        await button('重做').click();
        await sidebar.getByText('本页还没有标注。', { exact: true }).waitFor();
        await button('撤销').click();
        const tabId = await worker.evaluate(async url => {
          const [tab] = await chrome.tabs.query({ url });
          return tab.id;
        }, page.url());
        const toolbar = () => worker.evaluate(async tabId => {
          const key = 'toolbar-count:' + tabId;
          const state = await chrome.storage.session.get([key, 'toolbar-dark']);
          return { count: state[key], dark: state['toolbar-dark'], badge: await chrome.action.getBadgeText({ tabId }) };
        }, tabId);
        await poll(async () => (await toolbar()).count === 1);
        try {
          const verifyTheme = async (dark, count) => {
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            const state = await poll(async () => {
              const current = await toolbar();
              return current.dark === dark && current.count === count && current;
            });
            assert.equal(state.badge, '');
          };
          await verifyTheme(false, 1);
          await verifyTheme(true, 1);
          await button('退出标注').click();
          await host.waitFor({ state: 'detached' });
          await verifyTheme(false, null);
          await inject();
          await annotationCount.waitFor();
        } finally {
          await page.emulateMedia({ colorScheme: null });
        }
      });
    }
    if (!['02', '03', '04', '05'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('1440×900 DPR 2 high-image fixture fits the PNG budget and oversized headers fail safely', async () => {
        await page.goto(origin + '/picture');
        await inject();
        await button('编号').click();
        await move('.card', true);
        await note('Budget screenshot');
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
        await exportPages();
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
        await exportPages();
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
        assert.equal(await host.locator('.editor-frame').count(), 0);
        await pressEscape();
        assert.equal(await button('关系').getAttribute('aria-pressed'), 'true');
        await pressEscape();
        await host.locator('button[aria-label="编号"][aria-pressed="true"]').waitFor();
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
          await exportPages();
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
        await showSidebar();
        await button('删除 Reduce the card gap').click();
        assert.equal(await host.locator('.list-number').first().innerText(), '1');
        await button('退出标注').click();
        return { sameTargetMoves: 100, sameTargetRectReads: reads, gapCssPx: normal.items[0].relation.gap.x };
      });
    }
    if (!['02', '03', '04', '05', '06', '07'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('navigation preserves URL drafts and copies only selected text, including a closed page', async () => {
        await worker.evaluate(() => chrome.storage.local.get(null).then(data => chrome.storage.local.remove(Object.keys(data).filter(key => key.startsWith('draft:')))));
        await page.goto(origin + '/a');
        await inject();
        for (const [path, value] of [['/a', 'First page draft'], ['/b', 'Second page draft'], ['/c', 'Unselected third draft']]) {
          if (!page.url().endsWith(path)) await page.goto(origin + path);
          await button('编号').click();
          await move('.card', true);
          await note(value);
        }
        await page.evaluate(() => history.pushState({}, '', '/virtual'));
        await showSidebar();
        await choosePage('Page C').waitFor();
        await sidebar.getByText('本页还没有标注。', { exact: true }).waitFor();
        assert.equal(await choosePage('Page A').isChecked(), false);
        assert.equal(await button('复制文字').isEnabled(), false);
        await page.evaluate(() => history.back());
        await showSidebar();
        await pageGroup('Page C').getByRole('button', { name: 'Unselected third draft', exact: true }).waitFor();
        await page.goto(origin + '/a');
        await showSidebar();
        await pageGroup('Page A').getByRole('button', { name: 'First page draft', exact: true }).waitFor();
        assert.equal(await choosePage('Page A').isChecked(), true);
        await choosePage('Page B').check();
        await page.goto(origin + '/drafts-only');
        await showSidebar();
        await sidebar.getByText('本页还没有标注。', { exact: true }).waitFor();
        assert.equal(await choosePage('Page A').isChecked(), true);
        assert.equal(await choosePage('Page B').isChecked(), true);
        assert.equal(await choosePage('Page C').isChecked(), false);
        await page.goto(origin + '/a');
        await showSidebar();
        const inactive = await context.newPage();
        await inactive.goto(origin + '/untouched', { waitUntil: 'domcontentloaded' });
        assert.equal(await inactive.locator('#annotoai').count(), 0);
        await inactive.close();
        await page.bringToFront();
        await copyText();
        await host.getByText('已复制文字', { exact: true }).waitFor();
        await button('退出标注').click();
        const payload = await paste();
        assert.deepEqual(payload.map(item => item.type), ['text/plain']);
        const [{ text }] = payload;
        assert.equal(text.split('\n', 1)[0], '# 网页标注（2 页）');
        assert.match(text, /① First page draft/);
        assert.match(text, /① Second page draft/);
        assert.doesNotMatch(text, /Unselected third draft|随附截图|其余页面的截图/);
        const urls = await worker.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter(key => key.startsWith('draft:')));
        assert.equal(urls.length, 3);
        await writeFile(resolve(out, 'copy-selected.md'), text);
        return { drafts: urls.length, copiedPages: 2, textBytes: Buffer.byteLength(text) };
      });
    }
    if (!['02', '03', '04', '05', '06', '07', '08'].includes(process.env.ANNOTOAI_STAGE)) {
      await check('paths paste as absolute on-disk directory and ZIP filename after completion', async () => {
        await page.goto(origin + '/a');
        await inject();
        await showSidebar();
        if (await choosePage('Page B').isChecked()) await choosePage('Page B').uncheck();
        await button('设置').click();
        await host.getByRole('checkbox', { name: '另存后复制路径' }).check();
        const paths = [];
        for (const [radio, suffix] of [['散文件', '/changes.json'], ['ZIP', '']]) {
          await chooseSetting(host.getByRole('combobox', { name: '另存形态' }), radio === 'ZIP' ? 'zip' : 'files');
          await pressEscape();
          await exportPages();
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
          await chooseSetting(settings, action);
          if (label) await host.getByRole('textbox', { name: label }).fill(target);
          await pressEscape();
        };
        const active = () => worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].url);
        await page.bringToFront();
        const pagesBefore = context.pages().length;
        await copyText();
        await host.getByText('已复制文字').waitFor();
        assert.equal(await active(), page.url());
        assert.equal(context.pages().length, pagesBefore);
        await pickAction('tab', origin + '/receiver', '标签页 URL 或匹配模式');
        await copyText();
        await poll(async () => await active() === other.url());
        await pickAction('scheme', 'annotoai-test-no-handler://verify', 'App 协议地址');
        await copyText();
        await host.getByText('已复制文字').waitFor();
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
        await copyText();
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
      await check('selected pages export fresh annotated screenshots and a closed page blocks all output', async () => {
        const b = await context.newPage();
        await b.goto(origin + '/b');
        await inject(b);
        const bHost = b.locator('#annotoai');
        await bHost.getByRole('button', { name: '文字', exact: true }).click();
        const card = await b.locator('.card').first().boundingBox();
        await b.mouse.dblclick(card.x + 10, card.y - 19);
        await bHost.frameLocator('.editor-frame').getByRole('textbox').fill('Second page revised');
        await bHost.frameLocator('.editor-frame').getByRole('button', { name: '确认', exact: true }).click();
        await bHost.getByRole('button', { name: '退出标注', exact: true }).click();
        await bHost.waitFor({ state: 'detached' });
        await b.evaluate(() => { document.body.style.background = 'rgb(217, 236, 205)'; });

        await page.goto(origin + '/a');
        await page.bringToFront();
        await inject();
        await button('设置').click();
        await chooseSetting(host.getByRole('combobox', { name: '另存形态' }), 'files');
        await pressEscape();
        await showSidebar();
        await choosePage('Page B').check();
        await choosePage('Page C').check();
        const base = resolve(downloads, 'AnnoToAI');
        const count = (await readdir(base)).length;
        await exportPages();
        const error = sidebar.getByText(/无法导出「Page C」.*请打开此页/);
        await error.waitFor();
        assert.equal((await readdir(base)).length, count);
        await page.screenshot({ path: resolve(out, 'export-closed-page.png') });
        await choosePage('Page C').uncheck();

        await worker.evaluate(() => {
          const original = chrome.tabs.captureVisibleTab;
          globalThis.captureStarted = false;
          globalThis.restoreCapture = () => { chrome.tabs.captureVisibleTab = original; };
          chrome.tabs.captureVisibleTab = async (...args) => {
            globalThis.captureStarted = true;
            await new Promise(resolve => setTimeout(resolve, 1000));
            return original(...args);
          };
        });
        try {
          await exportPages();
          await poll(() => worker.evaluate(() => globalThis.captureStarted));
          await b.goto(origin + '/b-navigated');
          await sidebar.getByText(/Page B.*(跳转|变化|改变|关闭|取消)/).waitFor();
          assert.equal((await readdir(base)).length, count);
        } finally {
          await worker.evaluate(() => globalThis.restoreCapture());
        }
        await b.goto(origin + '/b');
        await b.evaluate(() => { document.body.style.background = 'rgb(217, 236, 205)'; });

        for (const navigation of ['document', 'spa']) {
          await worker.evaluate(() => {
            const original = chrome.tabs.captureVisibleTab;
            globalThis.capturingB = false;
            globalThis.restoreCapture = () => { chrome.tabs.captureVisibleTab = original; };
            chrome.tabs.captureVisibleTab = async (windowId, options) => {
              const [active] = await chrome.tabs.query({ active: true, windowId });
              if (new URL(active.url).pathname === '/b') {
                globalThis.capturingB = true;
                await new Promise(resolve => setTimeout(resolve, 1000));
              }
              return original(windowId, options);
            };
          });
          try {
            await exportPages();
            await poll(() => worker.evaluate(() => globalThis.capturingB));
            if (navigation === 'document') await page.goto(origin + '/initiator-navigated');
            else await page.evaluate(() => history.pushState({}, '', '/initiator-spa'));
            await sidebar.getByText(/无法导出「Page A」.*跳转/).waitFor();
            const [active] = await worker.evaluate(() => chrome.tabs.query({ active: true, currentWindow: true }));
            assert.equal(active.url, page.url());
            assert.equal((await readdir(base)).length, count);
            if (navigation === 'spa') {
              await hideSidebar();
              await page.goto(origin + '/unrelated');
              await showSidebar();
              assert.equal(await sidebar.getByText(/无法导出「Page A」/).count(), 0);
            }
          } finally {
            await worker.evaluate(() => globalThis.restoreCapture());
          }
          await page.goto(origin + '/a');
          await showSidebar();
          assert.equal(await choosePage('Page A').isChecked(), true);
          assert.equal(await choosePage('Page B').isChecked(), true);
        }

        const batch = async format => {
          const before = await readdir(base);
          await exportPages();
          const success = format === 'zip' ? '已另存 ZIP' : '已另存散文件';
          const result = sidebar.getByRole('status').filter({ hasText: /已另存|无法导出/ });
          await result.waitFor({ timeout: 15000 });
          assert.equal(await result.innerText(), success);
          const folders = (await readdir(base)).filter(folder => !before.includes(folder));
          assert.equal(folders.length, 1);
          const folder = resolve(base, folders[0]);
          const zip = resolve(folder, 'pack.zip');
          const names = (format === 'zip'
            ? execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n')
            : await readdir(folder)).sort();
          const read = name => format === 'zip'
            ? execFileSync('unzip', ['-p', zip, name], { maxBuffer: 2_100_000 })
            : readFile(resolve(folder, name));
          return { folder, names, read };
        };
        const verifyBundle = async (bundle, expectedB) => {
          assert.equal(bundle.names.length, 4);
          const metadata = JSON.parse(await bundle.read('changes.json'));
          const byTitle = new Map(metadata.pages.map(item => [item.page.title, item]));
          assert.deepEqual([...byTitle.keys()].sort(), ['Page A', 'Page B']);
          const text = (await bundle.read('changes.md')).toString();
          assert.equal(text.split('\n', 1)[0], '# 网页标注（2 页）');
          assert.match(text, /First page draft/);
          assert.match(text, /Second page revised/);
          assert.doesNotMatch(text, /Unselected third draft/);
          for (const [title, background, note] of [
            ['Page A', [245, 248, 252], 'First page draft'],
            ['Page B', expectedB, 'Second page revised'],
          ]) {
            const entry = byTitle.get(title);
            assert.equal(entry.items[0].n, 1);
            assert.equal(entry.items[0].note, note);
            assert.ok(bundle.names.includes(entry.image));
            assert.ok(text.includes(entry.image));
            const png = PNG.sync.read(await bundle.read(entry.image));
            const rgb = (x, y) => [...png.data.subarray((png.width * y + x) * 4, (png.width * y + x) * 4 + 3)];
            assert.deepEqual(rgb(png.width - 50, 300), background, title + ' sidebar region');
            assert.deepEqual(rgb(png.width / 2 | 0, png.height - 32), background, title + ' toolbar region');
            assert.ok(png.data.some((value, i, data) => i % 4 === 0 && value > 220 && data[i + 1] < 90 && data[i + 2] < 100));
          }
        };

        const loose = await batch('files');
        await verifyBundle(loose, [217, 236, 205]);
        assert.equal(await bHost.count(), 0);
        const active = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].url);
        assert.equal(active, page.url());
        await b.evaluate(() => { document.body.style.background = 'rgb(229, 214, 246)'; });
        await button('设置').click();
        await chooseSetting(host.getByRole('combobox', { name: '另存形态' }), 'zip');
        await pressEscape();
        await showSidebar();
        assert.equal(await choosePage('Page B').isChecked(), true);
        const zip = await batch('zip');
        await verifyBundle(zip, [229, 214, 246]);

        await pageGroup('Page C').getByRole('button', { name: 'Page C', exact: true }).click();
        await pageGroup('Page C').getByText('Unselected third draft', { exact: true }).waitFor();
        const opened = context.waitForEvent('page');
        await pageGroup('Page C').getByRole('button', { name: '打开页面', exact: true }).click();
        const c = await opened;
        await c.waitForURL(origin + '/c');
        const cList = c.locator('#annotoai').getByRole('button', { name: /^标注清单 · / });
        await cList.waitFor();
        await page.bringToFront();
        await confirmClear('Page C');
        await pageGroup('Page C').waitFor({ state: 'detached' });
        await poll(async () => (await cList.innerText()).startsWith('0｜'));
        await c.close();
        await pageGroup('Page A').getByRole('button', { name: '编辑 First page draft', exact: true }).click();
        const editor = editorFrame.getByRole('textbox');
        await editor.fill('Deleted while editing');
        assert.equal(await sidebar.getByRole('button', { name: '导出图文' }).isEnabled(), false);
        await pageGroup('Page A').getByRole('button', { name: '删除 First page draft', exact: true }).click();
        await editor.waitFor({ state: 'hidden' });
        await button('撤销').click();
        await pageGroup('Page A').getByRole('button', { name: '编辑 First page draft', exact: true }).click();
        assert.equal(await editor.inputValue(), 'First page draft');
        await note('First page revised from sidebar');
        await pageGroup('Page A').getByRole('button', { name: 'First page revised from sidebar', exact: true }).click();
        await sidebar.waitFor();
        await page.screenshot({ path: resolve(out, 'multi-page-sidebar.png') });
        await b.close();
        await button('退出标注').click();
        return { files: loose.folder, zip: zip.folder, freshPages: 2, closedPageWrites: 0 };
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
        await selectOnly('Frame host');
        await copyText();
        await host.getByText('已复制文字', { exact: true }).waitFor();
        await button('退出标注').click();
        const items = await paste();
        const text = items.find(item => item.type === 'text/plain').text;
        assert.match(text, /Only the frame[\s\S]*元素: .*iframe[\s\S]*选择器: `iframe`/);
      });
      await check('rapid edits persist only their latest URL revision and selection does not add undo entries', async () => {
        await page.goto(origin + '/edit-race');
        await inject();
        await worker.evaluate(() => {
          const original = chrome.storage.local.set;
          chrome.storage.local.set = async function (change) {
            if (Object.keys(change).some(key => key.startsWith('draft:'))) {
              chrome.storage.local.set = original;
              await new Promise(resolve => setTimeout(resolve, 1200));
            }
            return original.call(chrome.storage.local, change);
          };
        });
        await button('文字').click();
        await page.mouse.click(70, 420);
        await note('First revision');
        await button('编号').click();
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
        await annotationCount.click();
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
          const settingsBounds = await host.getByRole('complementary', { name: '设置' }).boundingBox();
          assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width);
          assert.ok(settingsBounds.x >= 0 && settingsBounds.x + settingsBounds.width <= width);
          observations.push({ width, toolbar: Math.round(bounds.width) });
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
        await selectOnly('Responsive host');
        await button('设置').click();
        await chooseSetting(host.getByRole('combobox', { name: '另存形态' }), 'zip');
        const pathSetting = host.getByRole('checkbox', { name: '另存后复制路径' });
        if (await pathSetting.isChecked()) await pathSetting.uncheck();
        await pressEscape();
        await exportPages();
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
        await button('编号').click();
        await move('.card', true);
        await note('Interrupted capture');
        await selectOnly('Switch host');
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
        await exportPages();
        await poll(() => worker.evaluate(() => globalThis.captureStarted));
        await other.bringToFront();
        await delay(1400);
        const active = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].url);
        assert.equal(active, other.url());
        await page.bringToFront();
        await host.getByText('截图已取消', { exact: false }).waitFor();
        assert.equal(await button('导出图文').isEnabled(), true);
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
    await check('shared note editing, numbered screenshot labels, element previews and movable toolbar', async () => {
      await button('退出标注').click();
      await host.waitFor({ state: 'detached' });
      await page.goto(origin + '/tool-feedback');
      await inject();
      const card = await page.locator('.card').first().boundingBox();
      const pixel = (x, y) => canvas.evaluate((c, point) => {
        const r = c.getBoundingClientRect();
        return [...c.getContext('2d').getImageData(
          Math.floor((point.x - r.x) * c.width / r.width), Math.floor((point.y - r.y) * c.height / r.height), 1, 1,
        ).data];
      }, { x, y });
      const alpha = async (x, y) => (await pixel(x, y))[3];
      for (const tool of ['编号', '文字']) {
        await button(tool).click();
        await move('.card');
        await poll(async () => (await alpha(card.x + 10, card.y + 10)) > 0);
      }
      await page.keyboard.down('Alt');
      await poll(async () => (await alpha(card.x + 10, card.y + 10)) === 0);
      await page.keyboard.up('Alt');
      await move('.card', true);
      await note('Anchored text');
      await poll(async () => (await alpha(card.x, card.y + 10)) > 200);
      assert.equal(await alpha(card.x + 10, card.y + 10), 0);
      assert.equal(await button('编号').innerText(), '1');
      const labelPoint = [card.x + 6, card.y - 19];
      assert.deepEqual(await pixel(...labelPoint), [165, 31, 50, 255]);
      await button('编号').click();
      await move('.card', true);
      await note('Numbered note');
      await poll(async () => (await pixel(...labelPoint))[0] === 255);

      await button('文字').click();
      await page.mouse.click(...labelPoint);
      assert.equal(await host.locator('.editor-frame').count(), 0);
      await page.mouse.dblclick(...labelPoint);
      assert.equal(await editorFrame.getByRole('textbox').inputValue(), 'Numbered note');
      await note('Edited numbered note');
      assert.deepEqual(await pixel(...labelPoint), [255, 255, 255, 255]);

      const toolbar = host.getByRole('toolbar');
      const count = annotationCount;
      const list = sidebar;
      const position = host.getByRole('combobox', { name: '工具栏位置' });
      assert.match(await count.innerText(), /^2｜\d+$/);
      assert.equal(await count.locator('svg.lucide-list').count(), 1);
      const countBounds = await count.boundingBox();
      assert.ok(countBounds.width > countBounds.height);
      const viewport = await page.evaluate(() => innerWidth);
      await showSidebar();
      assert.equal(await count.getAttribute('aria-expanded'), 'true');
      const number = list.locator('.annotation-row').filter({ hasText: 'Edited numbered note' }).locator('.list-number');
      assert.equal(await number.innerText(), '1');
      const numberColors = () => number.evaluate(node => {
        const { color, backgroundColor } = getComputedStyle(node);
        return { color, backgroundColor };
      });
      const baseline = await numberColors();
      assert.notEqual(baseline.backgroundColor, 'rgb(165, 31, 50)');
      const inkPoint = [card.x + 2, card.y - 19];
      await button('设置').click();
      const colorInput = host.locator('input[type="color"]');
      await colorInput.fill('#186ec2');
      await poll(async () => (await pixel(...inkPoint)).join() === '24,110,194,255');
      await button('关闭设置').click();
      await number.waitFor();
      assert.deepEqual(await numberColors(), baseline);
      await button('设置').click();
      await colorInput.fill('#e8404a');
      await button('关闭设置').click();
      await number.waitFor();
      assert.equal(await list.locator('.annotation-row').filter({ hasText: 'Anchored text' }).locator('.list-number').count(), 0);
      await button('删除 Edited numbered note').click();
      await poll(async () => (await pixel(...labelPoint))[0] === 165);
      const sideBounds = await list.boundingBox();
      const contentWidth = await page.evaluate(() => document.documentElement.clientWidth);
      assert.ok(Math.abs(contentWidth - sideBounds.x - sideBounds.width - 12) <= 2);
      assert.equal(await page.evaluate(() => innerWidth), viewport);
      await list.getByRole('button', { name: 'Anchored text', exact: true }).click();
      await list.waitFor();
      assert.ok(await list.isVisible());
      await button('收起工具栏').click();
      await toolbar.waitFor({ state: 'hidden' });
      await list.waitFor();
      await button('展开工具栏').click();
      await toolbar.waitFor();
      await page.screenshot({ path: resolve(out, 'toolbar-bottom-list.png') });

      await button('设置').click();
      assert.equal(await position.innerText(), '页面底部');
      await chooseSetting(position, 'top');
      await poll(async () => (await toolbar.boundingBox()).y === 16);
      if (await position.isVisible()) await button('设置').click();
      await showSidebar();
      assert.ok(Math.abs((await list.boundingBox()).x - sideBounds.x) <= 2);
      await hideSidebar();

      const grip = button('移动工具栏').last();
      const start = await toolbar.boundingBox();
      const handle = await grip.boundingBox();
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(handle.x + handle.width / 2 - 120, handle.y + handle.height / 2 + 210, { steps: 10 });
      await page.mouse.up();
      const floating = await toolbar.boundingBox();
      assert.ok(Math.abs(floating.x - (start.x - 120)) <= 1);
      assert.ok(Math.abs(floating.y - (start.y + 210)) <= 1);
      await button('退出标注').click();
      await host.waitFor({ state: 'detached' });
      await page.reload();
      await inject();
      await poll(async () => Math.abs((await toolbar.boundingBox()).y - floating.y) <= 1);
      assert.ok(Math.abs((await toolbar.boundingBox()).x - floating.x) <= 1);
      await grip.focus();
      await page.keyboard.press('ArrowRight');
      await poll(async () => Math.abs((await toolbar.boundingBox()).x - (floating.x + 24)) <= 1);
      await button('设置').click();
      assert.equal(await position.innerText(), '自由摆放');
      await page.screenshot({ path: resolve(out, 'toolbar-floating-settings.png') });
      await chooseSetting(position, 'bottom');
      await button('退出标注').click();
      await host.waitFor({ state: 'detached' });
      assert.deepEqual(errors, []);
    });
    await check('comment editor follows ink, flips at edges and reuses only confirmed multiline comments', async () => {
      await page.goto(origin + '/comment-editor');
      await inject();
      const editor = editorFrame.locator('.editor');
      const field = editor.getByRole('textbox', { name: '评论（可选）' });
      const history = editor.getByRole('button', { name: '历史', exact: true });
      const entries = editor.getByRole('group', { name: '历史', exact: true });
      const openFree = async (x, y) => {
        await page.keyboard.down('Alt');
        await page.mouse.click(x, y);
        await page.keyboard.up('Alt');
        await field.waitFor();
      };
      const viewport = () => page.evaluate(() => {
        const { clientWidth, clientHeight, scrollWidth, scrollHeight } = document.documentElement;
        return { clientWidth, clientHeight, scrollWidth, scrollHeight };
      });
      const baseline = await viewport();
      const cards = page.locator('.card');
      await cards.first().evaluate(card => { card.style.width = '560px'; card.style.height = '220px'; });
      const first = await cards.first().boundingBox();
      const second = await cards.last().boundingBox();
      const clickCard = box => page.mouse.click(box.x + 50, box.y + 30);
      for (const name of ['编号', '文字', '关系']) {
        await button(name).click();
        await clickCard(first);
        if (name === '关系') await clickCard(second);
        await editor.waitFor();
        const box = await editor.boundingBox();
        for (const target of name === '关系' ? [first, second] : [first]) {
          assert.ok(box.x >= target.x + target.width || box.x + box.width <= target.x
            || box.y >= target.y + target.height || box.y + box.height <= target.y, name + ' editor covers the target');
        }
        await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
      }

      await button('编号').click();
      await openFree(230, 310);
      await note('Legacy saved comment');
      await poll(() => worker.evaluate(async url => {
        const key = 'draft:' + url;
        const state = await chrome.storage.local.get([key, 'commentHistory']);
        return state[key]?.items[0].note === 'Legacy saved comment' && state.commentHistory?.includes('Legacy saved comment');
      }, page.url()));
      await worker.evaluate(() => chrome.storage.local.remove('commentHistory'));
      await openFree(430, 310);
      const initial = await editor.boundingBox();
      assert.ok(initial.y >= 327 && initial.y <= 345);
      assert.equal(await editor.evaluate(node => node.getRootNode().activeElement.tagName), 'TEXTAREA');
      assert.equal(await entries.isVisible(), false);
      await page.evaluate(() => scrollTo(0, 64));
      await poll(async () => Math.abs((await editor.boundingBox()).y - initial.y + 64) <= 2);
      assert.deepEqual(await viewport(), baseline);
      await history.click();
      await entries.getByRole('button', { name: 'Legacy saved comment' }).click();
      assert.equal(await field.inputValue(), 'Legacy saved comment');
      await field.fill('First line');
      await field.press('End');
      await field.press('Shift+Enter');
      await field.press('Shift+Enter');
      await field.pressSequentially('Last line');
      const multiline = 'First line\n\nLast line';
      assert.equal(await field.inputValue(), multiline);
      assert.equal(await editor.isVisible(), true);
      await editorFrame.getByRole('button', { name: '确认', exact: true }).click();
      await editor.waitFor({ state: 'detached' });
      await page.reload();
      await inject();
      await showSidebar();
      const group = pageGroup('Comment editor host');
      await group.getByRole('button', { name: 'First line Last line', exact: true }).waitFor();
      const device = await context.newCDPSession(page);
      await device.send('Emulation.setDeviceMetricsOverride', { width: 700, height: 660, deviceScaleFactor: 2, mobile: false });
      try {
        await group.getByRole('button', { name: '编辑 First line Last line', exact: true }).click();
        assert.equal(await field.inputValue(), multiline);
        const editBox = await editor.boundingBox();
        assert.ok(editBox.x + editBox.width < (await sidebar.boundingBox()).x);
        assert.equal(await entries.isVisible(), false);
        await history.click();
        await entries.getByRole('button', { name: 'First line Last line', exact: true }).click();
        await editorFrame.getByRole('button', { name: '确认', exact: true }).click();
      } finally {
        await device.send('Emulation.clearDeviceMetricsOverride');
        await device.detach();
      }
      await hideSidebar();

      const { clientWidth, clientHeight } = await viewport();
      await openFree(clientWidth - 35, clientHeight - 44);
      const edge = await editor.boundingBox();
      assert.ok(edge.x + edge.width <= clientWidth - 11);
      assert.ok(edge.y >= 11 && edge.y + edge.height <= clientHeight - 11);
      assert.ok(edge.y + edge.height < clientHeight - 44 || edge.x + edge.width < clientWidth - 35);
      const toolbar = await host.getByRole('toolbar').boundingBox();
      assert.ok(edge.x >= toolbar.x + toolbar.width || edge.x + edge.width <= toolbar.x
        || edge.y >= toolbar.y + toolbar.height || edge.y + edge.height <= toolbar.y);
      await field.fill('Discarded comment');
      await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
      await openFree(430, 380);
      await history.click();
      await entries.getByRole('button', { name: 'First line Last line', exact: true }).waitFor();
      assert.equal(await entries.getByRole('button', { name: 'First line Last line', exact: true }).count(), 1);
      assert.equal(await entries.getByRole('button', { name: 'Discarded comment', exact: true }).count(), 0);
      await entries.getByRole('button', { name: 'First line Last line', exact: true }).click();
      assert.equal(await field.inputValue(), multiline);
      await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
      await button('退出标注').click();
      await host.waitFor({ state: 'detached' });
    });
    await check('completed annotation click opens, expands and highlights the current sidebar row', async () => {
      await page.goto(origin + '/comment-sidebar');
      await inject();
      await button('文字').click();
      await page.mouse.click(150, 400);
      await note('Pick this comment');
      await page.mouse.click(450, 300);
      await note('Another comment');
      const group = pageGroup('Comment sidebar host');
      await showSidebar();
      await choosePage('Comment sidebar host').uncheck();
      const toggle = group.getByRole('button', { name: 'Comment sidebar host', exact: true });
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      await hideSidebar();
      await page.mouse.click(170, 400);
      await group.getByRole('button', { name: 'Pick this comment', exact: true }).waitFor();
      await poll(async () => (await group.getByRole('button', { name: 'Pick this comment', exact: true }).getAttribute('aria-current')) === 'true');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.equal(await choosePage('Comment sidebar host').isChecked(), false);
      assert.equal(await host.locator('.editor-frame').count(), 0);

      await page.mouse.move(470, 300);
      await page.mouse.down();
      await page.mouse.move(510, 330);
      await page.mouse.move(470, 300);
      await page.mouse.up();
      assert.equal(await group.getByRole('button', { name: 'Another comment', exact: true }).getAttribute('aria-current'), 'true');
      assert.equal(await group.getByRole('button', { name: 'Pick this comment', exact: true }).getAttribute('aria-current'), null);
      await hideSidebar();
      await page.mouse.move(170, 400);
      await page.mouse.down();
      await page.mouse.move(250, 455, { steps: 6 });
      await page.mouse.up();
      assert.equal(await sidebar.isVisible(), false);
      const textComment = editorFrame.getByRole('textbox', { name: '评论', exact: true });
      await page.mouse.dblclick(250, 455, { delay: 40 });
      assert.equal(await textComment.inputValue(), 'Pick this comment');
      await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
      await hideSidebar();

      const right = await page.evaluate(() => document.documentElement.clientWidth - 115);
      await page.mouse.click(right, 400);
      await note('Right edge comment');
      await page.mouse.click(right + 15, 400);
      const rightRow = group.getByRole('button', { name: 'Right edge comment', exact: true });
      await poll(async () => (await rightRow.getAttribute('aria-current')) === 'true');
      const actualHit = await host.evaluate((node, x) => Boolean(node.shadowRoot.elementFromPoint(x, 400)?.closest('.annotation-sidebar')), right + 15);
      assert.equal(actualHit, true);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      assert.equal(await textComment.inputValue(), 'Right edge comment');
      await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
      await hideSidebar();
      await page.mouse.click(right + 15, 400);
      await poll(async () => (await rightRow.getAttribute('aria-current')) === 'true');
      assert.equal(await choosePage('Comment sidebar host').isChecked(), false);
      await button('退出标注').click();
      await host.waitFor({ state: 'detached' });
    });
    await check('measurement highlights A immediately and editors preserve committed ink and scroll', async () => {
      await page.goto(origin + '/editor-preview');
      await inject();
      await page.evaluate(() => scrollTo(0, 64));
      await page.waitForFunction(() => scrollY === 64);
      const [first, second] = await Promise.all([0, 1].map(i => page.locator('.card').nth(i).boundingBox()));
      const inkAt = (x, y) => canvas.evaluate((c, point) => {
        const r = c.getBoundingClientRect();
        return [...c.getContext('2d').getImageData(
          Math.floor((point.x - r.x) * c.width / r.width), Math.floor((point.y - r.y) * c.height / r.height), 1, 1,
        ).data];
      }, { x, y });
      const priorInk = () => inkAt(430, 380);
      const fillA = () => inkAt(first.x + 60, first.y + 30);
      const fillB = () => inkAt(second.x + 25, second.y + 34);
      const editor = editorFrame.getByRole('textbox');
      await draw('矩形', [410, 380], [510, 460]);
      await poll(async () => (await priorInk())[3] === 255);
      const committed = await priorInk();

      await button('关系').click();
      await move('.card');
      await poll(async () => (await fillA())[3] > 0);
      await move('.card', true);
      await page.mouse.move(550, 400);
      await poll(async () => (await fillA())[3] >= 40);
      await page.screenshot({ path: resolve(out, 'measure-first-anchor.png') });
      const scroll = await page.evaluate(() => [scrollX, scrollY]);
      await page.mouse.click(second.x + 55, second.y + 38);
      await editor.waitFor();
      await poll(async () => (await fillA())[3] >= 40 && (await fillB())[3] >= 40);
      assert.deepEqual(await priorInk(), committed);
      assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), scroll);
      await editor.fill('First card spacing');
      await page.screenshot({ path: resolve(out, 'measure-edit-preview.png') });
      await editorFrame.getByRole('button', { name: '确认', exact: true }).click();

      for (const tool of ['编号', '文字']) {
        await button(tool).click();
        await page.mouse.click(590, 420);
        await editor.fill(`${tool} preview`);
        await poll(async () => (await inkAt(598, 407))[3] > 0);
        assert.deepEqual(await priorInk(), committed);
        assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), scroll);
        await editorFrame.getByRole('button', { name: '取消', exact: true }).click();
        await poll(async () => (await inkAt(598, 407))[3] === 0);
      }
      await annotationCount.click();
      assert.equal(await host.locator('.list-number').first().innerText(), '1');
      assert.equal(await host.locator('.list-number').first().evaluate(node => getComputedStyle(node).fontSize), '17px');
      await button('退出标注').click();
      await host.waitFor({ state: 'detached' });
      assert.deepEqual(errors, []);
    });
    await check('comment editing isolates page capture and bubble handlers through Enter release', async () => {
      await page.goto(origin + '/editor-keyboard');
      await page.evaluate(() => {
        window.hostKeys = [];
        for (const target of [window, document]) {
          for (const capture of [true, false]) {
            for (const kind of ['keydown', 'keypress', 'keyup']) {
              target.addEventListener(kind, event => window.hostKeys.push(
                [target === window ? 'window' : 'document', capture, kind, event.key]), capture);
            }
          }
        }
      });
      const hostKeys = () => page.evaluate(() => window.hostKeys);
      await inject();
      await move('.card', true);
      const field = editorFrame.getByRole('textbox');
      await field.waitFor();
      await page.keyboard.press('7');
      await field.pressSequentially('8 word');
      await field.press('ArrowLeft');
      await field.press('Backspace');
      await field.press('ArrowRight');
      await field.press('Shift+Enter');
      assert.equal(await field.inputValue(), '78 wod\n');
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
      const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
      await field.press(`${modifier}+a`);
      await field.press(`${modifier}+c`);
      await field.evaluate(field => field.setSelectionRange(field.value.length, field.value.length));
      await field.press(`${modifier}+v`);
      assert.equal(await field.inputValue(), '78 wod\n78 wod\n');
      await field.fill('中文');
      const cdp = await context.newCDPSession(page);
      try {
        await cdp.send('Input.imeSetComposition', { text: '测试', selectionStart: 2, selectionEnd: 2 });
        await page.keyboard.press('Enter');
        assert.equal(await field.isVisible(), true);
        await cdp.send('Input.insertText', { text: '测试' });
        assert.equal((await field.inputValue()).trim(), '中文测试');
      } finally {
        await cdp.detach();
      }
      await field.fill('中文测试');
      await field.press('Shift+Enter');
      await field.pressSequentially('9 done');
      assert.equal(await field.inputValue(), '中文测试\n9 done');
      await page.keyboard.down('Enter');
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      await host.locator('.editor-frame').waitFor({ state: 'detached' });
      assert.deepEqual(await hostKeys(), []);
      await showSidebar();
      const edit = sidebar.getByRole('button', { name: '编辑 中文测试 9 done', exact: true });
      await edit.click();
      assert.equal(await field.inputValue(), '中文测试\n9 done');
      await page.keyboard.press('Escape');
      await host.locator('.editor-frame').waitFor({ state: 'detached' });
      assert.deepEqual(await hostKeys(), []);
      await edit.click();
      await editorFrame.getByRole('button', { name: '确认', exact: true }).press('Enter');
      await host.locator('.editor-frame').waitFor({ state: 'detached' });
      assert.deepEqual(await hostKeys(), []);
      await page.keyboard.press('7');
      const keys = await hostKeys();
      for (const target of ['window', 'document']) {
        for (const capture of [true, false]) {
          assert.ok(keys.some(key => key.join() === [target, capture, 'keyup', '7'].join()));
        }
      }
      await button('退出标注').click();
    });

    await check('session keeps Click through navigation and restore while counts track all drafts', async () => {
      await worker.evaluate(() => chrome.storage.local.get(null).then(data => chrome.storage.local.remove(Object.keys(data).filter(key => key.startsWith('draft:')))));
      const other = await context.newPage();
      const otherHost = other.locator('#annotoai');
      const rect = otherHost.getByRole('button', { name: '矩形', exact: true });
      const otherCount = otherHost.getByRole('button', { name: /^标注清单 · / });
      try {
        await other.goto(origin + '/c');
        await inject(other);
        await rect.click();
        for (let index = 0; index < 12; index++) {
          await other.mouse.move(35 + index * 60, 450);
          await other.mouse.down();
          await other.mouse.move(70 + index * 60, 483);
          await other.mouse.up();
        }
        await poll(async () => (await otherCount.innerText()) === '12｜12');
      } finally {
        await other.close();
      }

      await page.goto(origin + '/a');
      await page.evaluate(() => document.querySelector('header').insertAdjacentHTML('beforeend',
        '<button type="button" popovertarget="site-menu">Host menu</button><div popover id="site-menu"><a href="/b">Host route</a></div>'));
      await page.getByRole('link', { name: 'Host route', includeHidden: true }).evaluate(link => link.addEventListener('click', event => {
        event.preventDefault();
        history.pushState({}, '', link.href);
        document.querySelector('#site-menu').hidePopover();
      }));
      await inject();
      const click = button('点击');
      const callout = button('编号');
      const countIs = (current, total) => poll(async () => (await annotationCount.innerText()) === `${current}｜${total}`);
      const stillClick = async () => assert.equal(await click.getAttribute('aria-pressed'), 'true');
      assert.equal(await callout.getAttribute('aria-pressed'), 'true');
      await countIs(0, 12);
      await annotationCount.focus();
      assert.equal(await annotationCount.getAttribute('aria-label'), '标注清单 · 本页 0 条 · 总计 12 条');
      await host.getByRole('tooltip').filter({ hasText: '本页 0 条 · 总计 12 条' }).waitFor();
      await click.click();
      await page.getByRole('button', { name: 'Host button' }).click();
      await page.getByRole('button', { name: 'Clicked' }).waitFor();
      await page.getByRole('button', { name: 'Host menu' }).click();
      await page.getByRole('link', { name: 'Host route' }).click();
      await page.waitForURL(origin + '/b');
      await stillClick();
      await countIs(0, 12);

      await page.evaluate(() => document.querySelector('header').insertAdjacentHTML('beforeend', '<a href="/c">Real page link</a>'));
      await page.getByRole('link', { name: 'Real page link' }).click();
      await page.waitForURL(origin + '/c');
      await click.waitFor();
      await stillClick();
      await countIs(12, 12);
      await page.goBack({ waitUntil: 'commit' });
      await page.waitForURL(origin + '/b', { waitUntil: 'commit' });
      await click.waitFor();
      await stillClick();
      await countIs(0, 12);
      await page.goForward({ waitUntil: 'commit' });
      await click.waitFor();
      await stillClick();
      await button('退出标注').click();
      await host.waitFor({ state: 'detached' });
      await page.goBack({ waitUntil: 'commit' });
      await page.waitForURL(origin + '/b', { waitUntil: 'commit' });
      await page.locator('.card').first().waitFor();
      assert.equal(await host.count(), 0);
      await inject();
      assert.equal(await callout.getAttribute('aria-pressed'), 'true');

      await move('.card', true);
      await note('From this page');
      await countIs(1, 13);
      await click.click();
      await showSidebar();
      await choosePage('Page C').check();
      await countIs(1, 13);
      await choosePage('Page C').uncheck();
      await countIs(1, 13);
      await sidebar.getByRole('button', { name: 'From this page', exact: true }).click();
      await stillClick();
      await sidebar.getByRole('button', { name: '删除 From this page', exact: true }).click();
      await countIs(0, 12);
      await button('撤销').click();
      await countIs(1, 13);
      await stillClick();

      const peer = await context.newPage();
      try {
        await peer.goto(origin + '/peer');
        await inject(peer);
        await peer.evaluate(() => history.replaceState({}, '', '/b'));
        const peerHost = peer.locator('#annotoai');
        const peerCount = peerHost.getByRole('button', { name: /^标注清单 · / });
        await poll(async () => (await peerCount.innerText()) === '1｜13');
        await peerHost.getByRole('button', { name: '矩形', exact: true }).click();
        await peer.mouse.move(300, 460);
        await peer.mouse.down();
        await peer.mouse.move(380, 490);
        await peer.mouse.up();
        await page.bringToFront();
        await countIs(2, 14);
        await stillClick();
        await confirmClear('Page C');
        await countIs(2, 2);
        await stillClick();
      } finally {
        await peer.close();
      }
      await button('退出标注').click();
      await inject();
      assert.equal(await callout.getAttribute('aria-pressed'), 'true');
      await button('退出标注').click();
    });
    await check('batch deletion includes folded and closed pages and preserves annotations added after confirmation', async () => {
      await worker.evaluate(() => chrome.storage.local.get(null).then(data =>
        chrome.storage.local.remove(Object.keys(data).filter(key => key.startsWith('draft:')))));
      await page.goto(origin + '/a');
      await inject();
      const add = async (target, label, x = 140) => {
        await target.bringToFront();
        const overlay = target.locator('#annotoai');
        const editor = overlay.frameLocator('.editor-frame');
        await overlay.getByRole('button', { name: '文字', exact: true }).click();
        await target.mouse.click(x, 420);
        await editor.getByRole('textbox').fill(label);
        await editor.getByRole('button', { name: '确认', exact: true }).click();
      };
      const other = await context.newPage();
      const closed = await context.newPage();
      const stored = urls => worker.evaluate(async paths => {
        const keys = paths.map(url => 'draft:' + url);
        const data = await chrome.storage.local.get(keys);
        return keys.map(key => data[key]?.items.map(item => item.note) ?? []);
      }, urls);
      const original = ['Current A', 'Open B', 'Closed C'];
      const scope = ['a', 'b', 'c'].map(path => origin + '/' + path);
      const countIs = (current, total) => poll(async () => (await annotationCount.innerText()) === `${current}｜${total}`);
      try {
        await other.goto(scope[1]);
        await inject(other);
        await add(other, original[1]);
        await closed.goto(scope[2]);
        await inject(closed);
        await add(closed, original[2]);
        await poll(async () => (await stored(scope))[2].includes(original[2]));
        await closed.close();
        await page.bringToFront();
        await add(page, original[0]);
        await countIs(1, 3);
        await showSidebar();
        for (const title of ['Page B', 'Page C']) {
          assert.equal(await pageGroup(title).getByRole('button', { name: title, exact: true }).getAttribute('aria-expanded'), 'false');
        }
        const trashB = sidebar.getByRole('button', { name: '清空该页标注：Page B', exact: true });
        await trashB.click();
        const confirmB = sidebar.getByRole('dialog', { name: '清空该页标注', exact: true });
        const clearB = confirmB.getByRole('button', { name: '确认清空', exact: true });
        await clearB.focus();
        const beforeMove = await trashB.boundingBox();
        const keyB = 'draft:' + scope[1];
        const draftB = await worker.evaluate(async key => {
          const draft = (await chrome.storage.local.get(key))[key];
          await chrome.storage.local.set({ [key]: { ...draft, updatedAt: '9999-01-01T00:00:00.000Z' } });
          return draft;
        }, keyB);
        const moved = await poll(async () => {
          const box = await trashB.boundingBox();
          return box.y !== beforeMove.y && box;
        });
        const dialog = await confirmB.boundingBox();
        assert.ok(Math.min(Math.abs(dialog.y - moved.y - moved.height), Math.abs(moved.y - dialog.y - dialog.height)) <= 5);
        assert.equal(await clearB.evaluate(node => node.getRootNode().activeElement === node), true);
        await worker.evaluate(key => chrome.storage.local.remove(key), keyB);
        await trashB.waitFor({ state: 'detached' });
        await confirmB.waitFor({ state: 'hidden' });
        await worker.evaluate(({ key, draft }) => chrome.storage.local.set({ [key]: draft }), { key: keyB, draft: draftB });
        await countIs(1, 3);

        const selectAll = sidebar.getByRole('checkbox', { name: '全选页面' });
        await selectAll.click();
        await sidebar.getByText('已选 3 页', { exact: true }).waitFor();
        for (const title of ['Page A', 'Page B', 'Page C']) assert.equal(await choosePage(title).isChecked(), true);
        await selectAll.click();
        await sidebar.getByText('已选 0 页', { exact: true }).waitFor();
        assert.equal(await button('删除所选标注').isEnabled(), false);
        assert.equal(await button('复制文字').isEnabled(), false);
        assert.equal(await button('导出图文').isEnabled(), false);
        await choosePage('Page A').check();
        await sidebar.getByText('已选 1 页', { exact: true }).waitFor();
        await selectAll.click();
        await choosePage('Page B').uncheck();
        const beforeConfirm = await sidebarGeometry();
        const footerButtons = sidebar.locator('.sidebar-export-actions button');
        const buttonSizes = await footerButtons.evaluateAll(buttons => buttons.map(button => {
          const { width, height } = button.getBoundingClientRect();
          return [Math.round(width), Math.round(height), !!button.querySelector('svg')];
        }));
        assert.equal(buttonSizes.length, 3);
        assert.ok(buttonSizes.every(([width, height, icon]) =>
          width === buttonSizes[0][0] && height === buttonSizes[0][1] && icon));
        await button('删除所选标注').click();
        const confirmPartial = host.getByRole('dialog', { name: '删除所选标注', exact: true });
        await confirmPartial.getByText('清除这 2 个页面的 2 条标注？', { exact: true }).waitFor();
        assert.deepEqual(await sidebarGeometry(), beforeConfirm);
        await confirmPartial.getByRole('button', { name: '取消' }).click();
        assert.deepEqual(await sidebarGeometry(), beforeConfirm);
        await sidebar.getByText('已选 2 页', { exact: true }).waitFor();
        assert.deepEqual(await stored(scope), original.map(note => [note]));
        assert.equal(await button('复制文字').isEnabled(), true);
        assert.equal(await button('导出图文').isEnabled(), true);

        await button('删除所选标注').click();
        await confirmPartial.getByText('清除这 2 个页面的 2 条标注？', { exact: true }).waitFor();
        await add(page, 'Added after confirmation', 440);
        await countIs(2, 4);
        await confirmPartial.getByText('清除这 2 个页面的 2 条标注？', { exact: true }).waitFor();
        await page.screenshot({ path: resolve(out, 'batch-delete-confirmation.png') });
        await confirmPartial.getByRole('button', { name: '确认清空' }).click();
        await countIs(1, 2);
        assert.deepEqual(await stored(scope), [['Added after confirmation'], [original[1]], []]);

        const recreate = await context.newPage();
        try {
          await recreate.goto(scope[2]);
          await inject(recreate);
          await add(recreate, 'New closed draft');
          await poll(async () => (await stored(scope))[2].includes('New closed draft'));
        } finally {
          await recreate.close();
        }
        await page.bringToFront();
        await countIs(1, 3);
        await selectAll.click();
        await button('清除全部标注').click();
        const confirmAll = host.getByRole('dialog', { name: '清除全部标注', exact: true });
        await confirmAll.getByText('清除这 3 个页面的 3 条标注？', { exact: true }).waitFor();
        await confirmAll.getByRole('button', { name: '确认清空' }).click();
        await countIs(0, 0);
        await sidebar.getByText('本页还没有标注。', { exact: true }).waitFor();
        await poll(async () => {
          const count = other.locator('#annotoai').getByRole('button', { name: /^标注清单 · / });
          return (await count.innerText()) === '0｜0';
        });
        assert.deepEqual(await stored(scope), [[], [], []]);
        await page.goto(scope[2]);
        await countIs(0, 0);
        await showSidebar();
        await sidebar.getByText('本页还没有标注。', { exact: true }).waitFor();
        return { originalPages: 3, partialPages: 2, partialAnnotations: 2, laterAnnotationPreserved: true, remaining: 0 };
      } finally {
        await other.close();
        if (!closed.isClosed()) await closed.close();
      }
    });

    await check('clearing comment history preserves drafts and starts a new history', async () => {
      const pages = ['/history-clear-a', '/history-clear-b'].map(path => origin + path);
      const originals = ['Original comment on page A', 'Original comment on page B'];
      const editor = editorFrame.locator('.editor');
      const field = editor.getByRole('textbox');
      const entries = editor.getByRole('group', { name: '历史', exact: true });
      const history = editor.getByRole('button', { name: '历史', exact: true });
      const cancel = editor.getByRole('button', { name: '取消', exact: true });
      const startComment = async (x = 440) => {
        await button('文字').click();
        await page.keyboard.down('Alt');
        await page.mouse.click(x, 380);
        await page.keyboard.up('Alt');
        await field.waitFor();
      };
      const drafts = () => worker.evaluate(urls => chrome.storage.local.get(urls.map(url => 'draft:' + url)), pages);

      for (const [index, url] of pages.entries()) {
        await page.goto(url);
        await inject();
        await startComment();
        await note(originals[index]);
      }
      const before = await poll(async () => {
        const records = await drafts();
        return pages.every((url, index) => records['draft:' + url]?.items[0].note === originals[index]) && records;
      });
      await poll(() => worker.evaluate(async notes => {
        const { commentHistory } = await chrome.storage.local.get('commentHistory');
        return notes.every(note => commentHistory?.includes(note));
      }, originals));
      await worker.evaluate(async legacy => {
        const { commentHistory } = await chrome.storage.local.get('commentHistory');
        await chrome.storage.local.set({ commentHistory: commentHistory.filter(note => note !== legacy) });
      }, originals[0]);
      await startComment(600);
      assert.equal(await entries.isVisible(), false);
      await history.click();
      for (const body of originals) await entries.getByRole('button', { name: body, exact: true }).waitFor();
      await cancel.click();

      await button('设置').click();
      await button('清除评论历史').click();
      await host.getByText('评论历史已清除', { exact: true }).waitFor();
      await page.screenshot({ path: resolve(out, 'comment-history-cleared.png') });
      await button('关闭设置').click();

      for (const [index, url] of pages.entries()) {
        await page.goto(url);
        await inject();
        await showSidebar();
        await sidebar.getByRole('button', { name: '编辑 ' + originals[index], exact: true }).click();
        assert.equal(await field.inputValue(), originals[index]);
        await history.click();
        await entries.getByText('暂无评论历史', { exact: true }).waitFor();
        await editor.getByRole('button', { name: '确认', exact: true }).click();
        await hideSidebar();
      }
      assert.deepEqual(await drafts(), before);
      await startComment(600);
      await history.click();
      await entries.getByText('暂无评论历史', { exact: true }).waitFor();
      await note('New reusable comment');
      await page.reload();
      await inject();
      await startComment(760);
      await history.click();
      const reusable = entries.getByRole('button', { name: 'New reusable comment', exact: true });
      await reusable.waitFor();
      assert.equal(await entries.getByRole('button').count(), 1);
      await reusable.click();
      assert.equal(await field.inputValue(), 'New reusable comment');
      await cancel.click();
      await button('退出标注').click();
      await host.waitFor({ state: 'detached' });
      return {
        legacyDraftVisibleBeforeClear: true, originalDraftRecordsPreserved: 2,
        historyEmptyAfterNavigation: true, newCommentReusedAfterReload: true,
      };
    });

  }
  await check('sidebar geometry, settings round trip, toolbar tab and annotation colors work across tabs and screenshots', async () => {
    const previous = await worker.evaluate(() => chrome.storage.local.get('settings'));
    await worker.evaluate(() => chrome.storage.local.remove('settings'));
    const a = await context.newPage();
    const b = await context.newPage();
    a.setDefaultTimeout(8000);
    b.setDefaultTimeout(8000);
    const hostA = a.locator('#annotoai');
    const hostB = b.locator('#annotoai');
    const button = (host, name) => host.getByRole('button', { name, exact: true });
    const showList = host => host.getByRole('button', { name: /^标注清单 · / }).click();
    const sidebar = hostA.getByRole('complementary', { name: '标注清单' });
    const settings = hostA.getByRole('complementary', { name: '设置' });
    const frame = hostA.locator('.sidebar-frame');
    const position = settings.getByRole('combobox', { name: '工具栏位置' });
    const selectB = sidebar.getByRole('checkbox', { name: '选择 Layout fixture B', exact: true });
    const groupB = sidebar.getByRole('button', { name: 'Layout fixture B', exact: true });
    const cdp = await context.newCDPSession(a);
    const narrowViewport = async (width, height) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
      await a.waitForFunction(({ width, height }) => innerWidth === width && innerHeight === height, { width, height });
      await a.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    };
    const dimensions = () => a.evaluate(() => ({
      width: document.documentElement.clientWidth, height: document.documentElement.clientHeight,
    }));
    const closeSettings = () => button(hostA, '关闭设置').click();
    const closeList = () => sidebar.getByRole('button', { name: /^关闭标注/ }).click();
    const move = async (target, x, y, dx, dy) => {
      await target.mouse.move(x, y);
      await target.mouse.down();
      await target.mouse.move(x + dx, y + dy, { steps: 8 });
      await target.mouse.up();
    };
    const paintAt = (host, x, y) => host.locator('canvas').evaluate((canvas, [x, y]) => {
      const { width, height } = canvas.getBoundingClientRect();
      return [...canvas.getContext('2d').getImageData(Math.round(x * canvas.width / width), Math.round(y * canvas.height / height), 1, 1).data];
    }, [x, y]);
    const sameLayout = (actual, expected) => ['x', 'y', 'width', 'height'].every(key => Math.abs(actual[key] - expected[key]) < 2);
    const blue = [24, 110, 194, 255];
    const pointA = [135, 265];
    const pointB = [155, 300];

    try {
      await b.goto(origin + '/layout-b');
      await inject(b);
      await button(hostB.getByRole('toolbar'), '矩形').click();
      await move(b, 130, pointB[1], 90, 40);
      await poll(async () => (await paintAt(hostB, ...pointB))[0] === 232);
      await button(hostB, '退出标注').click();
      await hostB.waitFor({ state: 'detached' });

      await a.bringToFront();
      await a.goto(origin + '/layout-a');
      await a.emulateMedia({ colorScheme: 'light' });
      await inject(a);
      await button(hostA, '矩形').click();
      for (let i = 0; i < 22; i++) await move(a, 110, pointA[1] + i * 5, 110, 40);
      await poll(async () => (await paintAt(hostA, ...pointA))[0] === 232);
      await showList(hostA);
      await sidebar.waitFor();
      const view = await dimensions();
      const initial = await frame.boundingBox();
      assert.ok(sameLayout(initial, { x: view.width - 244, y: 12, width: 232, height: view.height * 0.8 }));

      const rightCorner = await frame.locator('.sidebar-resize.right').boundingBox();
      const leftCorner = await frame.locator('.sidebar-resize.left').boundingBox();
      assert.ok(rightCorner.x > leftCorner.x);
      await move(a, leftCorner.x + 6, leftCorner.y + 6, -88, -160);
      const resized = await frame.boundingBox();
      assert.ok(sameLayout(resized, { x: initial.x - 88, y: initial.y, width: 320, height: initial.height - 160 }));
      const titleBar = await sidebar.getByRole('heading').boundingBox();
      await move(a, titleBar.x + 10, titleBar.y + 8, -180, 90);
      const moved = await frame.boundingBox();
      assert.ok(sameLayout(moved, { ...resized, x: resized.x - 180, y: resized.y + 90 }));

      await selectB.check();
      await groupB.click();
      const pages = sidebar.locator('.sidebar-pages');
      await pages.evaluate(list => { list.scrollTop = 140; });
      const beforeScroll = await pages.evaluate(list => list.scrollTop);
      assert.ok(beforeScroll >= 100);
      await button(hostA, '设置').click();
      await sidebar.waitFor({ state: 'hidden' });
      await settings.waitFor();
      assert.ok(sameLayout(await frame.boundingBox(), { ...moved, width: 324 }));
      await chooseSetting(settings.getByRole('combobox', { name: '复制后动作' }), 'tab');
      const target = settings.getByRole('textbox', { name: '标签页 URL 或匹配模式' });
      const address = 'https://example.com/workspace/annotations/*';
      await target.fill(address);
      assert.ok(await target.evaluate(input => input.offsetWidth >= input.parentElement.clientWidth - 1));
      const colorInput = settings.locator('input[type="color"]');
      assert.equal(await colorInput.inputValue(), '#e8404a');
      await colorInput.fill('#186ec2');
      await closeSettings();
      await sidebar.waitFor();
      assert.equal(await pages.evaluate(list => list.scrollTop), beforeScroll);
      assert.equal(await groupB.getAttribute('aria-expanded'), 'true');
      assert.equal(await selectB.isChecked(), true);
      await poll(async () => (await paintAt(hostA, ...pointA)).join() === blue.join());
      await button(hostA, '设置').click();
      assert.equal(await target.inputValue(), address);
      await closeSettings();
      await closeList();
      await showList(hostA);
      await poll(async () => sameLayout(await frame.boundingBox(), moved));

      await narrowViewport(280, 600);
      const narrow = await dimensions();
      const clamped = await frame.boundingBox();
      assert.ok(clamped.x >= 0 && clamped.x + clamped.width <= narrow.width);
      assert.ok(clamped.y >= 0 && clamped.y + clamped.height <= narrow.height, JSON.stringify({ clamped, narrow }));
      assert.ok(await sidebar.getByRole('button', { name: '导出图文', exact: true }).isEnabled());
      await sidebar.getByRole('heading').hover();
      await closeList();
      await cdp.send('Emulation.clearDeviceMetricsOverride');
      await showList(hostA);
      await poll(async () => sameLayout(await frame.boundingBox(), moved));
      await closeList();

      await button(hostA, '设置').click();
      await chooseSetting(position, 'top');
      await closeSettings();
      await narrowViewport(356, 420);
      await showList(hostA);
      await button(hostA, '设置').click({ timeout: 3000 });
      await a.screenshot({ path: resolve(out, 'annotation-settings-narrow.png') });
      await closeSettings();

      const toolbar = hostA.getByRole('toolbar');
      const note = button(hostA, '展开工具栏');
      const checkCollapse = async (whileCollapsed = async () => {}) => {
        const expanded = await toolbar.boundingBox();
        const logo = hostA.locator('.toolbar-toggle img');
        const expandedLogo = await logo.boundingBox();
        const expandedIcon = await logo.evaluate(img => img.currentSrc);
        await button(hostA, '收起工具栏').click();
        await toolbar.waitFor({ state: 'hidden' });
        assert.equal(await note.innerText(), 'AnnoToAI');
        await poll(async () => (await logo.evaluate(img => img.currentSrc)) !== expandedIcon);
        assert.equal(await note.evaluate(node => getComputedStyle(node).color), 'rgb(255, 255, 255)');
        assert.equal(await hostA.locator('.toolbar-brand').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(34, 42, 57)');
        assert.equal(await note.evaluate(node => node.getRootNode().activeElement === node), true);
        assert.ok(sameLayout(await logo.boundingBox(), expandedLogo));
        assert.equal((await hostA.locator('.toolbar-brand').boundingBox()).height, expanded.height);
        await whileCollapsed(expanded);
        await a.keyboard.press('Enter');
        await toolbar.waitFor();
        const reopened = await toolbar.boundingBox();
        assert.ok(sameLayout(reopened, expanded), JSON.stringify({ expanded, reopened }));
      };
      await checkCollapse();
      await closeList();
      await cdp.send('Emulation.clearDeviceMetricsOverride');

      for (const kind of ['bottom', 'top', 'floating']) {
        await button(hostA, '设置').click();
        await chooseSetting(position, kind);
        await closeSettings();
        await settings.waitFor({ state: 'hidden' });
        await sidebar.waitFor({ state: 'hidden' });
        await checkCollapse();
      }
      const toolbarGrip = button(hostA, '移动工具栏').first();
      const rightGrip = button(hostA, '移动工具栏').last();
      assert.equal(await button(hostA, '移动工具栏').count(), 2);
      assert.equal((await toolbarGrip.boundingBox()).width, 12);
      assert.equal((await rightGrip.boundingBox()).width, 12);
      const grip = await toolbarGrip.boundingBox();
      const floating = await toolbar.boundingBox();
      await move(a, grip.x + grip.width / 2, grip.y + grip.height / 2, 155 - floating.x, 220 - floating.y);
      await showList(hostA);
      await checkCollapse(async expanded => {
        const title = await sidebar.getByRole('heading').boundingBox();
        await move(a, title.x + 12, title.y + 8, expanded.x - moved.x - 10, expanded.y - moved.y - 80);
        const covering = await frame.boundingBox();
        const tab = await note.boundingBox();
        assert.ok(tab.x > covering.x && tab.y > covering.y &&
          tab.x + tab.width < covering.x + covering.width && tab.y + tab.height < covering.y + covering.height);
        await note.click({ trial: true });
        await sidebar.getByRole('button', { name: /^关闭标注/ }).click({ trial: true });
        await a.screenshot({ path: resolve(out, 'annotation-toolbar-floating-overlap.png') });
        const dragged = await sidebar.getByRole('heading').boundingBox();
        await move(a, dragged.x + 12, dragged.y + 8, moved.x - covering.x, moved.y - covering.y);
        await poll(async () => sameLayout(await frame.boundingBox(), moved));
        await note.focus();
      });
      await closeList();
      await button(hostA, '收起工具栏').click();
      const compact = hostA.locator('.toolbar-brand');
      const collapsed = await compact.boundingBox();
      const compactGrip = await toolbarGrip.boundingBox();
      assert.equal(await button(hostA, '移动工具栏').count(), 1);
      await move(a, compactGrip.x + compactGrip.width / 2, compactGrip.y + compactGrip.height / 2, 48, 40);
      const dragged = await compact.boundingBox();
      assert.ok(Math.abs(dragged.x - collapsed.x - 48) <= 1);
      assert.ok(Math.abs(dragged.y - collapsed.y - 40) <= 1);
      await note.click();
      assert.ok(sameLayout(await toolbar.boundingBox(), { ...floating, x: dragged.x, y: dragged.y }));
      const movedGrip = await toolbarGrip.boundingBox();
      await move(a, movedGrip.x + movedGrip.width / 2, movedGrip.y + movedGrip.height / 2, view.width - movedGrip.x - 15, 150);
      await narrowViewport(280, 600);
      await checkCollapse();
      await button(hostA, '收起工具栏').click();
      const narrowCompact = await compact.boundingBox();
      const narrowGrip = await toolbarGrip.boundingBox();
      await move(a, narrowGrip.x + narrowGrip.width / 2, narrowGrip.y + narrowGrip.height / 2, 100, 0);
      assert.ok((await compact.boundingBox()).x > narrowCompact.x + 70);
      await note.click();
      const narrowExpanded = await toolbar.boundingBox();
      assert.ok(narrowExpanded.x + narrowExpanded.width <= 280);
      await cdp.send('Emulation.clearDeviceMetricsOverride');

      await b.bringToFront();
      await inject(b);
      await showList(hostB);
      assert.ok(sameLayout(await hostB.locator('.sidebar-frame').boundingBox(), moved));
      await poll(async () => (await paintAt(hostB, ...pointB)).join() === blue.join());
      await hostB.getByRole('button', { name: /^关闭标注/ }).click();
      await button(hostB.getByRole('toolbar'), '矩形').click();
      await move(b, 130, pointB[1] + 80, 90, 45);
      await poll(async () => (await paintAt(hostB, pointB[0], pointB[1] + 80)).join() === blue.join());
      await button(hostB, '退出标注').click();
      await hostB.waitFor({ state: 'detached' });

      await a.bringToFront();
      await button(hostA, '设置').click();
      await chooseSetting(position, 'bottom');
      await closeSettings();
      await showList(hostA);
      const corner = await frame.locator('.sidebar-resize.right').boundingBox();
      await move(a, corner.x + 6, corner.y + 6, -170, -350);
      const minimum = await frame.boundingBox();
      assert.ok(sameLayout(minimum, { ...moved, width: 180, height: 240 }), JSON.stringify({ minimum, moved }));
      for (const name of ['复制文字', '导出图文']) {
        await sidebar.getByRole('button', { name, exact: true }).click({ trial: true });
      }
      await pages.evaluate(list => { list.scrollTop = 50; });
      assert.equal(await pages.evaluate(list => list.scrollTop), 50);
      await button(hostA, '设置').click();
      await button(hostA, '恢复默认布局').click();
      await closeSettings();
      await poll(async () => sameLayout(await frame.boundingBox(), initial));
      await sidebar.getByRole('button', { name: '导出图文', exact: true }).click();
      await sidebar.getByText('已另存散文件', { exact: true }).waitFor({ timeout: 15000 });
      const base = resolve(downloads, 'AnnoToAI');
      const folder = resolve(base, (await readdir(base)).sort().at(-1));
      const report = JSON.parse(await readFile(resolve(folder, 'changes.json'), 'utf8'));
      assert.equal(report.pages.length, 2);
      for (const { page, image, env } of report.pages) {
        const [x, y] = page.url.endsWith('/layout-a') ? pointA : pointB;
        const png = PNG.sync.read(await readFile(resolve(folder, image)));
        const offset = (Math.round(y * png.height / env.viewport.height) * png.width + Math.round(x * png.width / env.viewport.width)) * 4;
        assert.deepEqual([...png.data.subarray(offset, offset + 4)], blue);
      }
      await a.screenshot({ path: resolve(out, 'annotation-layout-restored.png') });
      return { initial, moved, clamped, preservedScroll: beforeScroll, customColor: blue, screenshots: report.pages.length };
    } finally {
      await a.close();
      await b.close();
      await worker.evaluate(previous => previous.settings ? chrome.storage.local.set(previous) : chrome.storage.local.remove('settings'), previous);
    }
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
