import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deleteDraftAnnotations, draftKey, saveDraft, sortedDrafts } from '../src/shared/drafts.ts';
import { draftsMarkdown } from '../src/shared/export.ts';

test('latest-per-URL drafts sort by edit time and numbering starts per page', () => {
  const make = (url, title, updatedAt) => ({
    url, title, updatedAt, revision: updatedAt, env: { mode: 'document' },
    items: [{ id: title, type: 'callout', at: { x: 1, y: 1 }, note: title, target: null }],
  });
  const a = make('https://a.test', 'A', '2026-12-03T14:05:00Z');
  const b = make('https://b.test', 'B', '2026-12-03T14:06:00Z');
  const updated = { ...a, updatedAt: '2026-12-03T14:07:00Z', revision: 'newer' };
  const data = { [draftKey(a.url)]: a, [draftKey(b.url)]: b };
  data[draftKey(a.url)] = updated;
  const drafts = sortedDrafts(data);
  assert.deepEqual(drafts, [b, updated]);
  assert.match(draftsMarkdown(drafts), /## 1\. B[\s\S]*① B[\s\S]*## 2\. A[\s\S]*① A/);
});


test('confirmed draft deletion preserves concurrent additions and stale edits cannot revive removed annotations', async t => {
  const note = id => ({ id, type: 'text', note: id, at: { x: 1, y: 1 }, target: null });
  const first = {
    url: 'https://first.test', title: 'First', revision: 'initial',
    updatedAt: '2026-12-03T14:05:00Z', env: { mode: 'document' }, items: [note('shared'), note('survivor')],
  };
  const other = { ...first, url: 'https://other.test', items: [note('shared')] };
  const data = { [draftKey(first.url)]: first, [draftKey(other.url)]: other };
  t.after(() => { delete globalThis.chrome; });
  globalThis.chrome = { storage: { local: {
    get: async keys => Object.fromEntries([keys].flat().map(key => [key, data[key]])),
    set: async values => { Object.assign(data, values); },
    remove: async keys => { for (const key of [keys].flat()) delete data[key]; },
  } } };

  await Promise.all([
    saveDraft({ ...first, revision: 'peer', items: [...first.items, note('added')] }, first.revision, [], ['added'], []),
    deleteDraftAnnotations([{ url: first.url, ids: ['shared'] }]),
    saveDraft({ ...first, revision: 'stale', items: [{ ...first.items[0], note: 'edited' }, first.items[1]] },
      first.revision, [], [], ['shared']),
  ]);

  assert.deepEqual(data[draftKey(first.url)].items.map(item => item.note), ['survivor', 'added']);
  assert.deepEqual(data[draftKey(other.url)].items.map(item => item.note), ['shared']);
});
