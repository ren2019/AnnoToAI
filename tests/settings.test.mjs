import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionTarget, urlMatches } from '../src/shared/after-copy.ts';
import { readSettings, defaults } from '../src/shared/settings.ts';

test('settings default to files and no action and reject unsafe or incomplete targets', () => {
  assert.deepEqual(readSettings(undefined), defaults);
  assert.deepEqual(readSettings({ format: 'zip' }), { ...defaults, format: 'zip' });
  assert.equal(actionTarget({ action: 'tab', target: 'https://example.test' }), 'https://example.test/');
  assert.equal(actionTarget({ action: 'tab', target: 'https://example.test/app/*' }), 'https://example.test/app/*');
  assert.equal(urlMatches('https://example.test/app/abc?x=1', 'https://example.test/app/*'), true);
  assert.equal(urlMatches('https://exampleXtest/app/abc', 'https://example.test/app/*'), false);
  assert.equal(actionTarget({ action: 'scheme', target: 'example-app://' }), 'example-app://');
  assert.equal(actionTarget({ action: 'scheme', target: 'javascript://example' }), null);
  assert.equal(actionTarget({ action: 'shortcuts', target: 'shortcuts://run-shortcut?name=Demo' }), 'shortcuts://run-shortcut?name=Demo');
  assert.equal(actionTarget({ action: 'shortcuts', target: 'shortcuts://run-shortcut?name=Demo&x-success=https://example.com' }), null);
});

test('toolbar position restores a dock edge or a valid viewport-relative position', () => {
  assert.deepEqual(readSettings({}).toolbarPosition, { kind: 'bottom' });
  for (const position of [{ kind: 'top' }, { kind: 'bottom' }, { kind: 'floating', x: 0, y: 1 }]) {
    assert.deepEqual(readSettings({ toolbarPosition: position }).toolbarPosition, position);
  }
  for (const x of [undefined, '0.5', NaN, Infinity, -0.1, 1.1]) {
    assert.deepEqual(readSettings({ toolbarPosition: { kind: 'floating', x, y: 0.5 } }).toolbarPosition, { kind: 'bottom' });
  }
});

test('sidebar and annotation preferences restore without changing legacy settings', () => {
  const sidebarLayout = { x: 25, y: 65, w: 260, h: 410 };
  assert.deepEqual(readSettings({ sidebarLayout, annotationColor: '#24EF86', format: 'zip' }), {
    ...defaults, sidebarLayout, annotationColor: '#24ef86', format: 'zip',
  });
  for (const invalid of [null, {}, { ...sidebarLayout, w: 0 }, { ...sidebarLayout, x: -4 }, { ...sidebarLayout, h: Infinity }]) {
    assert.equal(readSettings({ sidebarLayout: invalid }).sidebarLayout, null);
  }
  assert.equal(readSettings({ annotationColor: 'xyz' }).annotationColor, '#e8404a');
});

test('only supported default annotation tools are restored', () => {
  assert.equal(readSettings({ format: 'zip' }).defaultTool, 'callout');
  for (const tool of ['callout', 'click', 'text']) {
    assert.equal(readSettings({ defaultTool: tool }).defaultTool, tool);
  }
  for (const tool of ['rect', 'arrow', 'pair', '', 1, null]) {
    assert.equal(readSettings({ defaultTool: tool }).defaultTool, 'callout');
  }
});
