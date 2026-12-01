import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeSurfaceFit} from './phase3-validation.mjs';

test('consolida evidências reais do encaixe no STL sem declarar aprovação clínica', () => {
  const summary = summarizeSurfaceFit({
    surfaceFit: {
      enabled: true,
      clinicallyValidated: false,
      anchors: [
        {projectionOffsetMm: .2},
        {projectionOffsetMm: .35}
      ]
    },
    surfaceClearanceMm: .18,
    surfaceClearanceWarning: false,
    audit: {closed: true}
  });
  assert.equal(summary.status, 'review');
  assert.equal(summary.surfaceAvailable, true);
  assert.equal(summary.anchorCount, 2);
  assert.equal(summary.minProjectionOffsetMm, .2);
  assert.equal(summary.maxProjectionOffsetMm, .35);
  assert.equal(summary.clinicallyValidated, false);
  assert.match(summary.issues.join(' '), /validação clínica/i);
});

test('bloqueia a validação quando o contato STL indica invasão', () => {
  const summary = summarizeSurfaceFit({
    surfaceFit: {enabled: true, anchors: [{projectionOffsetMm: .2}]},
    surfaceClearanceMm: -.08,
    surfaceClearanceWarning: true
  });
  assert.equal(summary.status, 'blocked');
  assert.equal(summary.penetration, true);
  assert.match(summary.issues.join(' '), /invasão/i);
});

test('não inventa segurança quando não há âncoras da superfície', () => {
  const summary = summarizeSurfaceFit({surfaceFit: {enabled: false, anchors: []}});
  assert.equal(summary.status, 'blocked');
  assert.equal(summary.surfaceAvailable, false);
  assert.match(summary.issues.join(' '), /superfície STL/i);
});

