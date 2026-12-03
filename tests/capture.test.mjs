import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPixelBytes, outputSize, pngBudget } from '../src/shared/capture.ts';

test('pixel guard checks the original bitmap and caps the display image by area and long edge', () => {
  assert.doesNotThrow(() => checkPixelBytes(5000, 5000));
  assert.throws(() => checkPixelBytes(5000, 5001), /100 MB/);
  assert.deepEqual(outputSize(2880, 1800), { width: 2048, height: 1280 });
  assert.deepEqual(outputSize(2880, 1800, 0.5), { width: 1024, height: 640 });
  assert.equal(pngBudget(100, 100), 600000);
  assert.equal(pngBudget(2048, 1280), 1572864);
  assert.equal(pngBudget(3000, 1600), 2000000);
});
