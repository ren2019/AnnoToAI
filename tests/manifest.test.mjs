import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('built MV3 manifest exposes on-demand injection with the scheduled permissions', async () => {
  const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage', 'downloads']);
  assert.deepEqual(manifest.host_permissions, ['<all_urls>']);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.action.default_popup, undefined);
  assert.deepEqual(manifest.commands.toggle.suggested_key, { default: 'Ctrl+Shift+M', mac: 'Command+Shift+M' });
  await Promise.all([access('dist/content.js'), access('dist/' + manifest.background.service_worker)]);
});
