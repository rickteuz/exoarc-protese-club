import assert from 'node:assert/strict';
import { shiftedBounds, placementStamp } from './structure-placement.mjs';

const bounds = { min: [0, -2, 1], max: [4, 3, 9], size: [4, 5, 8] };
assert.deepEqual(shiftedBounds(bounds, [1.25, 0, -3]), {
  min: [1.25, -2, -2], max: [5.25, 3, 6], size: [4, 5, 8],
});
assert.notEqual(placementStamp('shape', [0, 0, 0]), placementStamp('shape', [0, 0.01, 0]));
assert.throws(() => shiftedBounds(bounds, [0, NaN, 0]));
