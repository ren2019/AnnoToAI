import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PNG } from 'pngjs';

test('built MV3 manifest exposes on-demand injection with the scheduled permissions', async () => {
  const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
  const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(manifest.version, packageJson.version);
  assert.equal(manifest.default_locale, 'en');
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage', 'downloads', 'offscreen']);
  assert.deepEqual(manifest.host_permissions, ['<all_urls>']);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.action.default_popup, undefined);
  assert.equal(manifest.homepage_url, 'https://github.com/ren2019/AnnoToAI');
  assert.deepEqual(manifest.options_ui, { page: 'about.html', open_in_tab: true });
  assert.deepEqual(manifest.commands.toggle.suggested_key, { default: 'Alt+Shift+M', mac: 'Option+Shift+M' });
  await Promise.all([access('dist/content.js'), access('dist/' + manifest.background.service_worker)]);
  await Promise.all(Object.values(manifest.icons).map(path => access('dist/' + path)));
  await Promise.all(Object.values(manifest.action.default_icon).map(path => access('dist/' + path)));
  await Promise.all([access('dist/' + manifest.options_ui.page), access('dist/about.js')]);
  await Promise.all(['github', 'issue'].map(icon => access(`dist/about/${icon}.svg`)));
  await Promise.all(['html', 'js'].map(ext => access(`dist/toolbar-theme.${ext}`)));
});

test('packaged locale catalogs have matching messages and substitution slots', async () => {
  const readLocale = async locale => JSON.parse(await readFile(`dist/_locales/${locale}/messages.json`, 'utf8'));
  const english = await readLocale('en');
  const readme = await readFile('README.md', 'utf8');
  const simplified = await readLocale('zh_CN');
  for (const catalog of [english, simplified]) {
    assert.ok(readme.includes(catalog.aboutTagline.message));
    assert.ok(readme.includes(catalog.aboutSummary.message));
  }
  for (const locale of ['zh_CN', 'zh_TW']) {
    const translated = await readLocale(locale);
    assert.deepEqual(Object.keys(translated), Object.keys(english));
    for (const [key, entry] of Object.entries(translated)) {
      assert.ok(entry.message, `${locale}/${key}`);
      assert.deepEqual(entry.placeholders, english[key].placeholders, `${locale}/${key}`);
    }
  }
});

test('toolbar icons match the cursor color while active, including without annotations', async () => {
  for (const [theme, idle, accent] of [
    ['light', [102, 117, 138], [232, 64, 74]], ['dark', [178, 193, 213], [93, 225, 194]],
  ]) {
    for (const state of ['idle', 'active', ...Array.from({ length: 9 }, (_, i) => String(i + 1)), '9plus']) {
      for (const size of [16, 32]) {
        const path = `dist/icons/${theme}/${state}-${size}.png`;
        const { data, width, height } = PNG.sync.read(await readFile(path));
        assert.equal(width, size, path);
        assert.equal(height, size, path);
        const offset = (size * (size / 4) + size / 8) * 4;
        const pixel = data.subarray(offset, offset + 4);
        const expected = state === 'idle' ? idle : accent;
        assert.ok(pixel[3] >= 180 && expected.every((channel, i) => Math.abs(pixel[i] - channel) <= 4), path);
      }
    }
  }
});
