import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveBoneSupportDimensions, deriveBoneSupportHeight} from './bone-support.mjs';
import {generatePlate} from './plate-geometry.mjs';

test('derives a concentric sleeve from the selected screw diameter', () => {
  const support = deriveBoneSupportDimensions({screwDiameter: 2.4, hole: 3});
  assert.equal(support.innerDiameter, 3);
  assert.equal(support.outerDiameter, 3.9);
  assert(support.outerRadius > support.innerRadius);
});

test('never creates negative support height when the bar is already flush', () => {
  assert.equal(deriveBoneSupportHeight({offsetMm: 0}), 0);
  assert.equal(deriveBoneSupportHeight({offsetMm: .1}), .05);
  assert(Math.abs(deriveBoneSupportHeight({offsetMm: 1, clearanceMm: .1, mergeMm: .05}) - .95) < 1e-12);
});

test('rejects non-positive support dimensions', () => {
  assert.throws(() => deriveBoneSupportDimensions({screwDiameter: 0, hole: 3}));
  assert.throws(() => deriveBoneSupportHeight({offsetMm: -1}));
});

test('adds closed sleeves only in the measured gap above a reference surface', async () => {
  const surface = {
    positions: new Float32Array([-20, 0, -10, 20, 0, -10, -20, 0, 10, 20, 0, 10]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    triangles: new Float32Array([-20, 0, -10, 20, 0, 10, 20, 0, -10, -20, 0, -10, -20, 0, 10, 20, 0, 10])
  };
  const result = await generatePlate({
    points: [-8, 8].map(x => ({position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation', diameter: 2.4})),
    width: 4, thickness: 1.5, hole: 3, offset: 1, supportHeight: 0,
    washerOuter: 5, washerHeight: .8, surface,
    surfaceFit: {enabled: true, source: 'bone STL'},
    boneSupport: {enabled: true, clearanceMm: .1, innerClearanceMm: .15, outerMarginMm: .45, mergeMm: .05}
  });
  assert.equal(result.components, 1);
  assert.equal(result.boneSupportSeats.length, 2);
  assert(result.boneSupportSeats.every(seat => seat.heightMm > .9));
  assert(result.boneSupportSeats.every(seat => Math.abs(seat.outerDiameterMm - 3.9) < 1e-9));
  assert(result.audit.boundsMm.min[1] >= .099);
  assert.equal(result.surfaceCrossingPoint, null);
});
