import test from 'node:test';
import assert from 'node:assert/strict';
import { auditMesh } from './mesh-audit.mjs';
import { repairQuantizedDegenerateFaces } from './mesh-cleanup.mjs';

test('collapses micro-edge degenerate faces while keeping closed manifold topology', () => {
  // Square pyramid base + apex split into two Float32-collinear/coincident vertices
  const vertices = new Float32Array([
    0, 0, 0,
    2, 0, 0,
    2, 2, 0,
    0, 2, 0,
    1, 1, 2,
    1 + 1e-14, 1, 2,
  ]);
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2,
    0, 1, 4,
    1, 2, 5,
    1, 5, 4, // degenerate micro-sliver across (4, 5)
    2, 3, 5,
    3, 0, 4,
    3, 4, 5, // opposite sliver sharing edge (4, 5)
  ]);
  assert.throws(() => auditMesh(vertices, indices), /faces degeneradas/);
  const cleaned = repairQuantizedDegenerateFaces(vertices, indices);
  const audit = auditMesh(vertices, cleaned);
  assert.equal(audit.closed, true);
  assert.equal(audit.degenerateTriangles, 0);
  assert.equal(audit.invalidEdges, 0);
  assert.equal(audit.triangles, 6);
});

test('leaves non-degenerate valid meshes completely unchanged', () => {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const indices = new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
  const cleaned = repairQuantizedDegenerateFaces(vertices, indices);
  assert.equal(cleaned, indices);
});
