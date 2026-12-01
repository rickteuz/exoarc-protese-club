import test from 'node:test';
import assert from 'node:assert/strict';
import {createReviewExportManifest} from './phase4-export.mjs';

test('cria manifesto único com hash, arquivos e status de validação', () => {
  const manifest = createReviewExportManifest({
    generatedAt: '2026-11-30T12:00:00.000Z',
    stlFile: 'estrutura-estudo-lower-mm.stl',
    stlSha256: 'abc123',
    stlBytes: 2048,
    report: {
      jaw: 'lower',
      units: 'mm',
      clearance: {verified: false, warning: true},
      geometry: {triangles: 12, closed: true, boundsMm: {min: [0, 0, 0], max: [1, 1, 1]}},
      surfaceFitSummary: {status: 'review'},
      qualitySummary: {status: 'blocked', exported: false},
      export: {verification: {valid: true}},
      limitations: ['Sem validação clínica']
    }
  });
  assert.equal(manifest.artifact, 'exoarc-review-export');
  assert.equal(manifest.validated, false);
  assert.equal(manifest.files.report, 'relatorio-geometrico-lower.json');
  assert.equal(manifest.stl.sha256, 'abc123');
  assert.equal(manifest.stl.bytes, 2048);
  assert.equal(manifest.stl.verification.valid, true);
  assert.equal(manifest.surfaceFit.status, 'review');
  assert.equal(manifest.quality.status, 'blocked');
  assert.match(manifest.limitations.join(' '), /Saída exportada como estudo/i);
});

test('não marca o pacote como validado sem evidência de folga verificada', () => {
  const manifest = createReviewExportManifest({report: {clearance: null}});
  assert.equal(manifest.validated, false);
  assert.equal(manifest.stl.sha256, null);
});

