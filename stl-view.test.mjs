import test from 'node:test';
import assert from 'node:assert/strict';
import { viewBasisFromSize } from './stl-view.mjs';

test('uses the thinnest STL axis as the superior view normal', () => {
  const basis = viewBasisFromSize([75, 60, 21]);
  assert.deepEqual(basis.top, [0, 0, 1]);
  assert.deepEqual(basis.front, [0, 1, 0]);
  assert.deepEqual(basis.side, [1, 0, 0]);
});

test('falls back to the anatomical demo basis for invalid bounds', () => {
  assert.deepEqual(viewBasisFromSize([0, 2, 3]).top, [0, 1, 0]);
});
