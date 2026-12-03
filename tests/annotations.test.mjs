import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numbered, marker } from '../src/shared/annotations.ts';

test('deleting a numbered note leaves a continuous sequence and shapes stay out of the text', () => {
  const at = { x: 60, y: 80 };
  const a = { id: 'a', type: 'callout', at, note: 'Free point', target: null };
  const b = { id: 'b', type: 'callout', at, note: 'Move this', target: null };
  const shape = { id: 's', type: 'rect', from: at, to: { x: 80, y: 100 } };
  assert.deepEqual(numbered([a, shape, b]).map(({ n, target }) => [n, target]), [[1, null], [2, null]]);
  assert.deepEqual(numbered([shape, b]).map(({ n, note }) => [marker(n), note]), [['①', 'Move this']]);
  assert.equal(marker(21), '(21)');
});
