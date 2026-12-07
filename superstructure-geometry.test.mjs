import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSuperstructure, SUPERSTRUCTURE_BAR_MODELS } from './superstructure-geometry.mjs';

const sampleArchPillars = [
  { id: 1, position: [-18, 0.0, 6], normal: [0, 1, 0], height: 3, baseDiameter: 5, topDiameter: 4.8 },
  { id: 2, position: [-6, 1.8, -2], normal: [0, 1, 0], height: 3, baseDiameter: 5, topDiameter: 4.8 },
  { id: 3, position: [6, 0.9, -2], normal: [0, 1, 0], height: 3, baseDiameter: 5, topDiameter: 4.8 },
  { id: 4, position: [18, -0.5, 6], normal: [0, 1, 0], height: 3, baseDiameter: 5, topDiameter: 4.8 }
];

for (const model of SUPERSTRUCTURE_BAR_MODELS) {
  test(`generates a closed single-component upper bar for model "${model.id}" with leveled cylinders`, async () => {
    const result = await generateSuperstructure({
      miniPillars: sampleArchPillars,
      style: model.id,
      barWidthMm: model.defaultWidthMm,
      barHeightMm: model.defaultHeightMm,
      planeOffsetMm: 5.5,
      tibaseRecess: true
    });
    assert.equal(result.components, 1, `${model.id} must be one solid component`);
    assert.equal(result.audit.closed, true, `${model.id} mesh must be watertight`);
    assert(result.volume > 100, `${model.id} should have realistic metallic volume`);
    assert.equal(result.cylinders.length, 4);
    // All cylinder tops must reach the same leveled horizontal plane regardless of base Y differences
    const topYs = result.cylinders.map(c => c.topPosition[1]);
    const spread = Math.max(...topYs) - Math.min(...topYs);
    assert(spread < 0.02, `Upper bar tops must be leveled, got spread ${spread} mm`);
    // Deeper pillar (id 4 at y=-0.5) must automatically receive a taller cylinder than highest pillar (id 2 at y=1.8)
    const h2 = result.cylinders.find(c => c.id === 2).heightMm;
    const h4 = result.cylinders.find(c => c.id === 4).heightMm;
    assert(h4 > h2 + 2.0, `Expected deeper pillar cylinder (${h4}) to compensate height vs (${h2})`);
  });
}

test('rejects superstructure generation with fewer than 2 mini pillars', async () => {
  await assert.rejects(
    () => generateSuperstructure({ miniPillars: [sampleArchPillars[0]] }),
    /pelo menos 2 mini pilares/
  );
});
