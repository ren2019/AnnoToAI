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
