import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './vendor/three/build/three.module.js';
import { ensureBoxProjectedUVs, computeWeldedStlNormals, applyRealisticStlMaterial, REALISTIC_STL_PROFILES } from './stl-materials.mjs';

test('generates finite box-projected UVs for raw STL geometries without UVs', () => {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0,  10, 0, 0,  0, 0, 10,
    0, 0, 0,  0, 10, 0,  0, 0, 10,
  ], 3));
  assert.equal(geom.attributes.uv, undefined);
  ensureBoxProjectedUVs(geom, 12);
  assert.ok(geom.attributes.uv);
  assert.equal(geom.attributes.uv.count, 6);
  for (let i = 0; i < geom.attributes.uv.array.length; i += 1) {
    assert.ok(Number.isFinite(geom.attributes.uv.array[i]));
  }
});

test('applies realistic distinct PBR profiles for gingiva, bone, and prosthesis', () => {
  const gum = applyRealisticStlMaterial(new THREE.MeshPhysicalMaterial(), 'gingiva');
  const bone = applyRealisticStlMaterial(new THREE.MeshPhysicalMaterial(), 'bone');
  const prosthesis = applyRealisticStlMaterial(new THREE.MeshPhysicalMaterial(), 'prosthesis');

  assert.equal(gum.color.getHex(), REALISTIC_STL_PROFILES.gingiva.color);
  assert(gum.clearcoat > 0.25, 'Gingiva should have moist mucosal clearcoat');
  assert.equal(bone.color.getHex(), REALISTIC_STL_PROFILES.bone.color);
  assert(bone.roughness >= 0.68, 'Bone should keep matte cortical roughness');
  assert(prosthesis.metalness < 0.1 && prosthesis.clearcoat >= 0.6, 'Prosthesis should look like ceramic/enamel rather than raw metal');
  assert.equal(gum.side, THREE.DoubleSide);
});

test('computes welded smooth normals across shared STL vertices without altering any coordinate', () => {
  // Two non-indexed triangles sharing an edge along X=0 at a gentle 20-deg bend
  const coords = new Float32Array([
    -5, 0, 0,   0, 0, 0,   0, 0, 10,
     0, 0, 0,   5, 1.8, 0, 0, 0, 10,
  ]);
  const snapshot = new Float32Array(coords);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(coords, 3));
  computeWeldedStlNormals(geom, 55);
  // Coordinates must remain bit-for-bit identical (zero invented geometry)
  assert.deepEqual(geom.attributes.position.array, snapshot);
  const n = geom.attributes.normal;
  // Shared vertex (0,0,0) at indices 1 and 3 must now have identical smooth normals
  assert(Math.abs(n.getX(1) - n.getX(3)) < 1e-6);
  assert(Math.abs(n.getY(1) - n.getY(3)) < 1e-6);
  assert(Math.abs(n.getZ(1) - n.getZ(3)) < 1e-6);
});
