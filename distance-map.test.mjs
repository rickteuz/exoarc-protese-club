import test from 'node:test';
import assert from 'node:assert/strict';
import { computeVertexDistanceMap, pointInExemptRegion } from './distance-map.mjs';

test('limits gingiva-contact exemption to the local bone-fitted sleeve', () => {
  const region = { basePosition: [0, 0, 0], topPosition: [0, 2, 0], outerRadiusMm: 1 };
  assert.equal(pointInExemptRegion([.9, 1, 0], [region]), true);
  assert.equal(pointInExemptRegion([1.2, 1, 0], [region]), false);
  assert.equal(pointInExemptRegion([.9, 2.3, 0], [region]), false);
});

test('keeps the sleeve exemption aligned after the structure is moved', () => {
  const region = {basePosition:[0,-2,0],topPosition:[0,0,0],outerRadiusMm:1};
  const surface = {positions:new Float32Array([30,0,0,33,0,0]),normals:new Float32Array([0,1,0,0,1,0]),count:2};
  const vertices = new Float32Array([0,-.5,0,3,-.5,0]);
  const result = computeVertexDistanceMap(vertices,surface,[30,0,0],null,null,[region]);
  assert.deepEqual([...result.contactMask],[0,1]);
  assert.equal(result.worstPoint[0],33);
});

test('marks non-penetrating gaps as safe and flags penetration beyond 0.05 mm', () => {
  const surface = {
    positions: new Float32Array([0, 0, 0, 10, 0, 0, 20, 0, 0]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
    count: 3
  };
  // Positive distances are not considered contact; only penetration past
  // the agreed 0.05 mm threshold is marked red.
  // Vertex 3: penetrating below surface (y = -0.5 mm -> red)
  const vertices = new Float32Array([
    0, 1.0, 0,
    10, 0.2, 0,
    20, 0.05, 0,
    0, -0.5, 0
  ]);

  const result = computeVertexDistanceMap(vertices, surface);
  assert.equal(result.colors.length, vertices.length);
  assert.deepEqual([...result.contactMask], [0, 0, 0, 1]);
  assert.equal(result.counts.safe, 3);
  assert.equal(result.counts.caution, 0);
  assert.equal(result.counts.contact, 1);
  assert(result.minDistanceMm < 0);
  assert.deepEqual(result.worstPoint, [0, -0.5, 0]);

  // Positive distances remain in the non-contact color.
  assert(result.colors[1] > result.colors[0] && result.colors[1] > result.colors[2]);
  // Vertex 1 (0.2 mm clearance) is not a contact.
  assert(result.colors[4] > result.colors[3] && result.colors[4] > result.colors[5]);
  // Vertex 2 (0.05 mm clearance) is not a penetration.
  assert(result.colors[7] > result.colors[6] && result.colors[7] > result.colors[8]);
  // Vertex 3 should be red-dominant
  assert(result.colors[9] > result.colors[10] && result.colors[9] > result.colors[11]);
});

test('projects underside fit clearance onto top-facing vertices when vertex normals are provided', () => {
  const surface = {
    positions: new Float32Array([0, 0, 0, 10, 0, 0]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0]),
    count: 2
  };
  const vertices = new Float32Array([
    0, 0.18, 0,
    0, 1.68, 0,
    10, 0.85, 0,
    10, 2.35, 0
  ]);
  const vertexNormals = new Float32Array([
    0, -1, 0,
    0, 1, 0,
    0, -1, 0,
    0, 1, 0
  ]);
  const dm = computeVertexDistanceMap(vertices, surface, [0, 0, 0], 0.12, vertexNormals);
  assert.equal(dm.counts.safe, 4);
  assert.equal(dm.counts.caution, 0);
  assert.equal(dm.counts.contact, 0);
});

test('applies translation offset when computing vertex distances', () => {
  const surface = {
    positions: new Float32Array([0, 0, 0]),
    normals: new Float32Array([0, 1, 0]),
    count: 1
  };
  const vertices = new Float32Array([0, 0.05, 0]);
  const shifted = computeVertexDistanceMap(vertices, surface, [0, 0.20, 0]);
  assert.equal(shifted.counts.safe, 1);
  assert.equal(shifted.counts.contact, 0);
});
