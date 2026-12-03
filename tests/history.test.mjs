import assert from 'node:assert/strict';
import { test } from 'node:test';
import { History } from '../src/shared/history.ts';
import { moved } from '../src/shared/annotations.ts';

test('move, remove, undo, redo and a fresh edit use immutable snapshots', () => {
  const h = new History();
  const original = [{ type: 'text', id: 'note', note: 'Before', at: { x: 20, y: 30 }, target: null }];
  h.push(original);
  const translated = [moved(original[0], { x: 10, y: 15 })];
  h.push(translated);
  assert.deepEqual(h.undo([]), translated);
  assert.deepEqual(h.undo(translated), original);
  assert.deepEqual(h.redo(original), translated);
  assert.deepEqual(translated[0].at, { x: 30, y: 45 });
  assert.deepEqual(original[0].at, { x: 20, y: 30 });
  h.push(translated);
  assert.equal(h.canRedo, false);
});
