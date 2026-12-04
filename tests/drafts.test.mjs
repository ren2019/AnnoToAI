import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftKey, sortedDrafts } from '../src/shared/drafts.ts';
import { pageExport, pagesMarkdown } from '../src/shared/export.ts';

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
  const pages = drafts.map(draft => pageExport({
    title: draft.title, url: draft.url, capturedAt: draft.updatedAt,
  }, draft.env, draft.items));
  assert.match(pagesMarkdown(pages, b.url), /## 1\. B[\s\S]*① B[\s\S]*## 2\. A[\s\S]*① A[\s\S]*Use Copy this page/);
});
