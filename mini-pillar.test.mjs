import test from 'node:test';
import assert from 'node:assert/strict';
import {createMiniPillarSpec, validateMiniPillarSpec} from './mini-pillar.mjs';

test('records 5 mm as circumference and exposes the derived diameter', () => {
  const result = validateMiniPillarSpec({
    outerDimensionMm: 5,
    outerDimensionReference: 'circumference',
    centralBoreMm: 2.5,
    wallThicknessMm: 1.5
  });
  assert.equal(result.valid, false);
  assert.equal(result.spec.outerDimensionReference, 'circumference');
  assert(Math.abs(result.spec.outerDiameterMm - 5 / Math.PI) < 1e-12);
  assert.equal(result.spec.dimensionStatus, 'pending-confirmation');
  assert.match(result.errors.join(' '), /furo central/i);
});

test('keeps the user-selected wall thickness options', () => {
  const spec = createMiniPillarSpec({wallThicknessMm: 2.5});
  assert.deepEqual(spec.wallThicknessOptionsMm, [1.5, 2, 2.5]);
  assert.equal(spec.wallThicknessMm, 2.5);
});

test('rejects a central bore that is incompatible with a confirmed outer diameter', () => {
  const result = validateMiniPillarSpec({
    outerDimensionMm: 5,
    outerDimensionReference: 'diameter',
    centralBoreMm: 5,
    wallThicknessMm: 1.5
  });
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /furo central/i);
});

