import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import Ajv from 'ajv';
import { draftsMarkdown, json, markdown, pageExport } from '../src/shared/export.ts';
import { isDraftSelection } from '../src/shared/export-session.ts';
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

test('copy text keeps page order, URLs, and page-local numbering', () => {
  const first = { ...page, env, updatedAt: page.capturedAt, revision: '1', items: notes };
  const second = {
    ...first, url: 'https://example.test/closed', title: 'Closed page', revision: '2',
    items: [{ ...notes[2], note: 'Move the button' }, { ...notes[2], type: 'text', note: 'Plain label' }],
  };
  assert.match(draftsMarkdown([first]), /\*\*Page:\*\* Store[\s\S]*① Shorten heading/);
  const text = draftsMarkdown([second, first]);
  assert.match(text, /## 1\. Closed page[\s\S]*https:\/\/example\.test\/closed[\s\S]*① Move the button[\s\S]*- Plain label[\s\S]*## 2\. Store[\s\S]*① Shorten heading/);
  assert.doesNotMatch(text, /shot\.png|Screenshot|Captured/);
});

test('multiline comments keep line breaks in copied Markdown, export and JSON', () => {
  const note = 'First line\n\nLast line';
  const items = [{ ...notes[0], note }];
  const data = pageExport(page, env, items);
  const draft = { ...page, env, updatedAt: page.capturedAt, revision: '1', items };
  for (const text of [markdown(data), draftsMarkdown([draft])]) {
    assert.match(text, /① First line *\n +\n +Last line/);
  }
  assert.equal(JSON.parse(json(data)).items[0].note, note);
});

test('pasted comment fences cannot open a Markdown block across later annotations', () => {
  const note = 'Pasted example\n~~~js\nconst x = 1\n```js\n# Heading\n2. List';
  const items = [{ ...notes[0], note }, notes[2]];
  const data = pageExport(page, env, items);
  const text = markdown(data);
  assert.ok(text.includes('   \\~~~js  \n   const x = 1  \n   \\```js  \n   \\# Heading  \n   2\\. List'));
  assert.match(text, /② Free point/);
  assert.equal(JSON.parse(json(data)).items[0].note, note);
});

test('export selection requires ordered, distinct URL and revision references', () => {
  const selected = { url: page.url, revision: '1' };
  assert.ok(isDraftSelection([selected]));
  assert.equal(isDraftSelection([selected, { ...selected, revision: '2' }]), false);
  assert.equal(isDraftSelection([{ url: page.url }]), false);
  assert.equal(isDraftSelection([]), false);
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
