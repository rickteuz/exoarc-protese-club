import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import { pickRulerPoint, rulerDistance } from './ruler.mjs';

test('picks the next visible surface when the front face is cut away', () => {
  const scene = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(6, 6);
  const front = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, 0, -1), 1)]
  }));
  const back = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  front.position.z = 2;
  scene.add(front, back);
  scene.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(1, 2, 5), new THREE.Vector3(0, 0, -1));
  const anchor = pickRulerPoint(ray, [front, back]);
  assert.equal(anchor.mesh, back);
  assert.deepEqual(anchor.local.toArray(), [1, 2, 0]);
  scene.visible = false;
  assert.equal(pickRulerPoint(ray, [front, back]), null);
});

test('measures straight-line 3D distance and follows a moving endpoint', () => {
  const a = { mesh: new THREE.Group(), local: new THREE.Vector3() };
  const b = { mesh: new THREE.Group(), local: new THREE.Vector3(3, 4, 0) };
  b.mesh.position.z = 12;
  assert.equal(rulerDistance(a, b), 13);
  b.mesh.position.z = 0;
  assert.equal(rulerDistance(a, b), 5);
});
