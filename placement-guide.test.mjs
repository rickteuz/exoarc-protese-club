import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildPlacementGuideRoute, buildPlacementGuideGeometry } from './placement-guide.mjs';

test('returns null when fewer than two points exist', () => {
  assert.equal(buildPlacementGuideRoute({ pins: [{ position: [0, 0, 0], normal: [0, 1, 0] }] }), null);
});

test('includes hovered ghost screw in live preview route before click', () => {
  const route = buildPlacementGuideRoute({
    pins: [{ position: [0, 0, 0], normal: [0, 1, 0] }],
    ghost: { kind: 'screw', position: [12, 0, 4], normal: [0, 1, 0] },
    offset: 0.2,
    thickness: 1.5,
  });
  assert.ok(route);
  assert.equal(route.orderedCount, 2);
  assert(route.samples.length >= 12);
  const geom = buildPlacementGuideGeometry(route, 4);
  assert.ok(geom);
  assert(geom.attributes.position.count === route.samples.length * 2);
  assert(geom.index.count > 0);
});

test('interleaves mini pillars and hovered ghost mini pillar along the arch', () => {
  const route = buildPlacementGuideRoute({
    pins: [
      { id: 1, position: [-10, 0, 0], normal: [0, 1, 0] },
      { id: 2, position: [10, 0, 0], normal: [0, 1, 0] },
    ],
    miniPillars: [{ id: 1, position: [-3, 0, 2], normal: [0, 1, 0] }],
    ghost: { kind: 'miniPillar', position: [4, 0, 2], normal: [0, 1, 0] },
  });
  assert.ok(route);
  assert.equal(route.orderedCount, 4);
  const xs = route.centers.map((c) => c.x);
  assert.deepEqual(xs, [-10, -3, 4, 10]);
});

test('wires ghost STL preview and live guide in app.js', async () => {
  const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
  assert.match(app, /loadBmf24Template\(length\)/);
  assert.match(app, /addEventListener\('pointermove',updatePlacementGhost\)/);
  assert.match(app, /function updatePlacementGuide\(/);
});
