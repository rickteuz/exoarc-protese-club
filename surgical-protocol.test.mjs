import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSurgicalProtocolHtml } from './surgical-protocol.mjs';

test('builds printable HTML protocol with escaped case name, pins, and bar parameters', () => {
  const html = buildSurgicalProtocolHtml({
    caseName: 'Paciente <Teste> & Silva',
    jaw: 'lower',
    generatedAt: '2026-11-12T17:00:00.000Z',
    parameters: {
      width: 4,
      thickness: 1.5,
      hole: 3,
      offset: 0.2,
      supportHeight: 4,
      washerOuter: 5,
      washerHeight: 0.8
    },
    pins: [
      { number: 1, diameter: 2.4, length: 16, heightOffset: 0.5, role: 'fixation' },
      { number: 2, diameter: 2.4, length: 18, heightOffset: -0.2, role: 'support' }
    ],
    planningReview: [{label: 'Parafuso 1', gingivaThicknessMm: 2.35, distanceToBoneMm: 7.8, angleDeg: 12.4, estimatedDepthMm: 7.8, status: 'measured'}],
    clearance: { minDistanceMm: 0.42 },
    exportInfo: { file: 'estrutura-estudo-lower-mm.stl', sha256: 'abc123' }
  });

  assert.match(html, /Exo Implant CAD/);
  assert.match(html, /Paciente &lt;Teste&gt; &amp; Silva/);
  assert.match(html, /4\.0 mm/);
  assert.match(html, /1\.5 mm/);
  assert.match(html, /5\.0 mm/);
  assert.match(html, /Ø 2,4 × 16 mm/);
  assert.match(html, /Ø 2,4 × 18 mm/);
  assert.match(html, /abc123/);
  assert.match(html, /Revisão local dos pontos/);
  assert.match(html, /2\.35 mm/);
  assert.match(html, /12,4°/);
});
