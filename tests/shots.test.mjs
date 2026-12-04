import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import Ajv from 'ajv';
import { multiFiles } from '../src/shared/download.ts';
import { selectShots } from '../src/shared/shots.ts';

const date = '2026-12-03T14:05:00Z';
const env = {
  engine: 'blink', browser: { name: 'Chromium', version: '159' }, os: 'macOS', dpr: 2, zoom: 1,
  viewport: { width: 1440, height: 900 }, document: { width: 1440, height: 1200 },
  scrollX: 0, scrollY: 0, mode: 'document', extensionVersion: '0.1.0',
};
const drafts = Array.from({ length: 5 }, (_, index) => ({
  url: `https://app.example/page-${index + 1}`, title: `Page ${index + 1}`, revision: 'current',
}));
const shots = drafts.map(({ url, title, revision }, index) => ({
  url, revision, png: 'data:image/png;base64,' + btoa('Fixture PNG ' + index),
  data: { page: { url, title, capturedAt: date }, env, image: 'shot.png',
    items: [{ n: 1, type: 'callout', note: title, point: { x: 20, y: 40 }, target: null }] },
}));

test('missing and mismatched screenshots block multi-page selection and name the affected pages', () => {
  const old = { ...shots[1], revision: 'old' };
  assert.deepEqual(selectShots(drafts.slice(0, 3), [old, shots[2]]), { type: 'missing', pages: [
    { url: drafts[0].url, title: drafts[0].title, state: 'missing' },
    { url: drafts[1].url, title: drafts[1].title, state: 'outdated' },
  ] });
  assert.deepEqual(selectShots(drafts, [...shots].reverse()), { type: 'ready', shots });
});

test('five pages produce five unchanged images and one schema-valid Markdown/JSON pair in the same order', async () => {
  const files = multiFiles(shots);
  assert.equal(files.length, 7);
  assert.deepEqual(files.slice(0, 5).map(file => file.url), shots.map(shot => shot.png));
  const text = await (await fetch(files[5].url)).text();
  const data = await (await fetch(files[6].url)).json();
  const validate = new Ajv().compile(JSON.parse(await readFile('src/shared/schema/annotoai-1.json', 'utf8')));
  assert.ok(validate(data), JSON.stringify(validate.errors));
  for (let index = 0; index < shots.length; index++) {
    const name = `shot-0${index + 1}-page-${index + 1}.png`;
    assert.equal(files[index].name, name);
    assert.equal(data.pages[index].image, name);
    assert.equal(data.pages[index].page.url, drafts[index].url);
    assert.ok(text.includes(`## ${index + 1}. Page ${index + 1}\n**URL:** ${drafts[index].url}\n**Captured:** ${date}\n**Screenshot:** ${name}`));
  }
});
