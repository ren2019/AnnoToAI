import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moved, noteLabelRect, numbered, marker } from '../src/shared/annotations.ts';

test('deleting a numbered note leaves a continuous sequence and shapes stay out of the text', () => {
  const at = { x: 60, y: 80 };
  const a = { id: 'a', type: 'callout', at, note: 'Free point', target: null };
  const b = { id: 'b', type: 'callout', at, note: 'Move this', target: null };
  const shape = { id: 's', type: 'rect', from: at, to: { x: 80, y: 100 } };
  assert.deepEqual(numbered([a, shape, b]).map(({ n, target }) => [n, target]), [[1, null], [2, null]]);
  assert.deepEqual(numbered([shape, b]).map(({ n, note }) => [marker(n), note]), [['①', 'Move this']]);
  assert.equal(marker(21), '(21)');
});

test('moving text preserves the placement used by its draft', () => {
  const at = { x: 60, y: 80 };
  const rect = { x: 40, y: 45, w: 100, h: 70 };
  const target = { rect, selector: '#target', path: '#target', text: '', tag: 'div' };
  const text = { id: 'text', type: 'text', at, target, note: 'Pure text' };
  const delta = { x: 12, y: 15 };
  const legacy = moved(text, delta);
  assert.equal(noteLabelRect(legacy), undefined);
  assert.deepEqual(legacy.at, { x: 72, y: 95 });

  for (const item of [{ ...text, type: 'callout' }, { ...text, offset: { x: 0, y: 0 } }]) {
    const dragged = moved(item, delta);
    assert.equal(noteLabelRect(dragged), rect);
    assert.deepEqual(dragged.at, at);
    assert.deepEqual(dragged.offset, delta);
  }
});
