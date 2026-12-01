import test from 'node:test';
import assert from 'node:assert/strict';
import {isBoneThicknessSegment, measureGingivaThickness, thicknessAvailabilityReason} from './gingiva-thickness.mjs';

test('mede a distância entre a superfície externa e o limite interno segmentado', () => {
  const result = measureGingivaThickness({
    outerPositions: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]),
    outerNormals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
    innerPositions: new Float32Array([0, 2, 0, 1, 2, 0, 2, 2, 0]),
    maxThicknessMm: 5,
    cellSizeMm: 1
  });
  assert.equal(result.status, 'measured');
  assert.equal(result.measuredSamples, 3);
  assert.equal(result.meanMm, 2);
  assert.equal(result.medianMm, 2);
});

test('não inventa medição sem as duas superfícies', () => {
  const result = measureGingivaThickness({outerPositions: [0, 0, 0], innerPositions: []});
  assert.equal(result.status, 'unavailable');
  assert.equal(result.measuredSamples, 0);
});

test('classifica somente rótulos ósseos para o limite interno', () => {
  assert.equal(isBoneThicknessSegment('Mandible bone'), true);
  assert.equal(isBoneThicknessSegment('Osso alveolar'), true);
  assert.equal(isBoneThicknessSegment('Nervo alveolar inferior'), false);
});

test('explica por que um STL isolado não fornece espessura', () => {
  assert.match(thicknessAvailabilityReason({hasOuter: true}), /STL isolado/);
  assert.match(thicknessAvailabilityReason({hasOuter: true, hasDicom: true}), /alinhamento/);
  assert.equal(thicknessAvailabilityReason({hasOuter: true, hasReferences: true, registrationConfirmed: true}), null);
});
