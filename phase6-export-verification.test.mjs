import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyExportedStl} from './phase6-export-verification.mjs';

function binaryStl(triangles) {
  const bytes = new Uint8Array(84 + triangles.length * 50);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, triangles.length, true);
  triangles.forEach((triangle, index) => {
    const offset = 84 + index * 50;
    triangle.forEach((point, pointIndex) => point.forEach((value, axis) => view.setFloat32(offset + 12 + pointIndex * 12 + axis * 4, value, true)));
  });
  return bytes;
}

test('confirma um tetraedro binário fechado e orientado', () => {
  const triangles = [
    [[0, 0, 0], [0, 1, 0], [1, 0, 0]],
    [[0, 0, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  ];
  const result = verifyExportedStl(binaryStl(triangles), {expectedTriangles: 4});
  assert.equal(result.valid, true);
  assert.equal(result.closed, true);
  assert.equal(result.consistentWinding, true);
  assert.equal(result.triangleCount, 4);
  assert.equal(result.expectedTrianglesMatch, true);
});

test('bloqueia arquivo truncado ou com divergência da prévia', () => {
  const bytes = binaryStl([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]]);
  const truncated = verifyExportedStl(bytes.slice(0, -1));
  assert.equal(truncated.valid, false);
  const mismatch = verifyExportedStl(bytes, {expectedTriangles: 2});
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.expectedTrianglesMatch, false);
});
