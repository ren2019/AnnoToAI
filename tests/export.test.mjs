import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import Ajv from 'ajv';
import { json, markdown, pageExport } from '../src/shared/export.ts';
import { retryCapture } from '../src/shared/capture.ts';

const page = { title: 'Store', url: 'https://example.test/', capturedAt: '2026-12-03T14:05:00Z' };
const env = {
  engine: 'blink', browser: { name: 'Chromium', version: '159' }, os: 'macOS', dpr: 2, zoom: 1.25,
  viewport: { width: 1440, height: 900 }, document: { width: 1440, height: 3200 },
  scrollX: 0, scrollY: 72, mode: 'document', extensionVersion: '0.1.0',
};
const point = { x: 10, y: 20 };
const target = { selector: '#shop', path: 'main > h1', text: 'Store', rect: { ...point, w: 60, h: 30 }, tag: 'h1' };
const notes = [
  { id: '1', type: 'callout', at: point, target, note: 'Shorten heading' },
  { id: '2', type: 'rect', from: point, to: { x: 20, y: 40 } },
  { id: '3', type: 'callout', at: point, target: null, note: 'Free point' },
];

test('JSON and Markdown agree on page, ordered notes and target', async () => {
  const validate = new Ajv().compile(JSON.parse(await readFile('src/shared/schema/annotoai-1.json', 'utf8')));
  const data = pageExport(page, env, notes);
  const machine = JSON.parse(json(data));
  assert.ok(validate(machine), JSON.stringify(validate.errors));
  assert.deepEqual(machine.items.map(({ n, note }) => [n, note]), [[1, 'Shorten heading'], [2, 'Free point']]);
  assert.deepEqual(machine.items[0].target, target);
  assert.equal(machine.items[1].target, null);
  const text = markdown(data);
  assert.match(text, /Store[\s\S]*① Shorten heading[\s\S]*#shop[\s\S]*② Free point/);
  assert.doesNotMatch(text, /extensionVersion|1\.25|"rect"/);
});

test('capture only retries rate limits with an upper bound of four attempts', async () => {
  let runs = 0;
  let waits = 0;
  await assert.rejects(retryCapture(async () => {
    runs++;
    throw Error('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND');
  }, async () => { waits++; }), /MAX_CAPTURE/);
  assert.deepEqual([runs, waits], [4, 3]);
  await assert.rejects(retryCapture(async () => { throw Error('inactive'); }, async () => { waits++; }), /inactive/);
  assert.equal(waits, 3);
});
