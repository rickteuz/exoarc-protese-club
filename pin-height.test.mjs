import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import { heightPosition } from './pin-height.mjs';

test('moves a pin along its local insertion axis', () => {
  const base = new THREE.Vector3(2, 3, 4);
  const identity = new THREE.Quaternion();
  assert.deepEqual(heightPosition(base, identity, 2).toArray(), [2, 5, 4]);
  assert.deepEqual(heightPosition(base, identity, -1.5).toArray(), [2, 1.5, 4]);
});

test('respects an inclined pin axis', () => {
  const quarterTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  const result = heightPosition(new THREE.Vector3(), quarterTurn, 3);
  assert.ok(result.distanceTo(new THREE.Vector3(-3, 0, 0)) < 1e-9);
});
