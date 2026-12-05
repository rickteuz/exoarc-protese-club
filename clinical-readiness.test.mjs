import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateClinicalReadiness } from './clinical-readiness.mjs';

const good = {
  unitsConfirmed: true,
  patientContextConfirmed: true,
  registrationConfirmed: true,
  geometryAudit: {closed: true, consistentWinding: true},
  surfaceFitSummary: {surfaceAvailable: true, penetration: false},
  clearance: {verified: true, warning: false},
  gingivaThickness: {status: 'measured', coverage: .95, measuredSamples: 100, minMm: 1, maxMm: 3},
  componentDefinitions: {manufacturingReady: true, blockers: []}
};

test('blocks manufacturing when a safety prerequisite is missing', () => {
  const result = evaluateClinicalReadiness({...good, registrationConfirmed: false});
  assert.equal(result.digitalManufacturingEligible, false);
  assert.match(result.blockers.join(' '), /alinhamento/i);
});

test('keeps clinical release separate from digital manufacturing readiness', () => {
  const result = evaluateClinicalReadiness(good);
  assert.equal(result.digitalManufacturingEligible, true);
  assert.equal(result.clinicalReleaseEligible, false);
  assert.match(result.warnings.join(' '), /validação clínica/i);
});
