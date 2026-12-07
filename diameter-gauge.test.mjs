import test from 'node:test';
import assert from 'node:assert/strict';
import { fitCircle2D, measureCoaxialFeature } from './diameter-gauge.mjs';

test('fits a 2D circle accurately from sampled circular ring points', () => {
  const pts = [];
  for (let i = 0; i < 24; i++) {
    const a = (2 * Math.PI * i) / 24;
    pts.push([3.5 + 2.4 * Math.cos(a), -1.2 + 2.4 * Math.sin(a)]);
  }
  const fit = fitCircle2D(pts);
  assert(fit, 'Expected valid circle fit');
  assert(Math.abs(fit.diameter - 4.8) < 1e-4, `Expected Ø 4.80 mm, got ${fit.diameter}`);
  assert(Math.abs(fit.cx - 3.5) < 1e-4);
  assert(Math.abs(fit.cy - (-1.2)) < 1e-4);
});

test('measures exact diameter on mini pillar collar, screw body, and TiBase chimney', () => {
  const mp = measureCoaxialFeature({
    hitPoint: [2.4, 0.8, 0],
    kind: 'miniPillar',
    origin: [0, 0, 0],
    axis: [0, 1, 0],
    part: 'Mini pilar 1'
  });
  assert(Math.abs(mp.diameterMm - 4.8) < 1e-6);
  assert.match(mp.label, /Colar/);

  const screw = measureCoaxialFeature({
    hitPoint: [1.2, -5.0, 0],
    kind: 'screw',
    origin: [0, 0, 0],
    axis: [0, 1, 0],
    part: 'Parafuso 3'
  });
  assert(Math.abs(screw.diameterMm - 2.4) < 1e-6);
  assert.match(screw.label, /Corpo/);

  const tb = measureCoaxialFeature({
    hitPoint: [1.9, 2.6, 0],
    kind: 'tibase',
    origin: [0, 0, 0],
    axis: [0, 1, 0],
    part: 'TiBase · MP 1'
  });
  assert(Math.abs(tb.diameterMm - 3.8) < 1e-6);
  assert.match(tb.label, /Chaminé/);
});

test('distinguishes internal cavity vs external wall on mini pillar cups and screw holes', () => {
  const stations = [
    { stationType: 'miniPillarCup', id: 2, origin: [10, 0, 0], axis: [0, 1, 0], innerRadiusMm: 2.45, maxRadiusMm: 3.6 },
    { stationType: 'screwSeat', number: 4, origin: [0, 0, 0], axis: [0, 1, 0], holeRadiusMm: 1.5, maxRadiusMm: 3.2 }
  ];
  const innerCup = measureCoaxialFeature({
    hitPoint: [12.45, 0.5, 0],
    hitNormal: [-1, 0, 0],
    kind: 'structure',
    stations
  });
  assert(Math.abs(innerCup.diameterMm - 4.9) < 1e-6);
  assert.match(innerCup.label, /Cavidade interna/);

  const outerCup = measureCoaxialFeature({
    hitPoint: [13.1, 0.5, 0],
    hitNormal: [1, 0, 0],
    kind: 'structure',
    stations
  });
  assert(Math.abs(outerCup.diameterMm - 6.2) < 1e-6);
  assert.match(outerCup.label, /Copinho externo/);

  const bore = measureCoaxialFeature({
    hitPoint: [1.5, 0.2, 0],
    hitNormal: [-1, 0, 0],
    kind: 'structure',
    stations
  });
  assert(Math.abs(bore.diameterMm - 3.0) < 1e-6);
  assert.match(bore.label, /Furo interno/);
});
