import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measure, relationText } from '../src/shared/relation.ts';

const rect = (x, y, w = 100, h = 60) => ({ x, y, w, h });
const at = '2026-12-03T14:05:00Z';

test('relation axes use nearest edges, including diagonal, touching and nested elements', () => {
  const a = rect(10, 20);
  const horizontal = measure(a, rect(134, 20), at);
  assert.deepEqual([horizontal.axis, horizontal.gap], ['horizontal', { x: 24, y: null }]);
  const vertical = measure(a, rect(11, 105), at);
  assert.deepEqual([vertical.axis, vertical.gap], ['vertical', { x: null, y: 25 }]);
  assert.ok(vertical.align.includes('left'));
  assert.ok(!measure(a, rect(13, 105), at).align.includes('left'));
  const diagonal = measure(a, rect(130, 90), at);
  assert.deepEqual([diagonal.axis, diagonal.gap], ['diagonal', { x: 20, y: 10 }]);
  assert.equal(measure(a, rect(110, 20), at).gap.x, 0);
  const overlap = measure(a, rect(20, 30, 30, 40), at, true);
  assert.equal(overlap.axis, 'overlap');
  assert.deepEqual(overlap.overlap, { w: 30, h: 40 });
  assert.equal(overlap.contains, true);
  assert.deepEqual(overlap.sizeDelta, { w: -70, h: -20 });
  assert.equal(overlap.bbox, true);
  assert.equal(relationText(overlap), 'Overlap 30×40px');
  assert.deepEqual(measure(a, a, at).overlap, { w: 100, h: 60 });
});
