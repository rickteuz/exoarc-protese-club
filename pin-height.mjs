import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';

export function heightPosition(basePosition, quaternion, offsetMm) {
  const base = basePosition.clone();
  const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion).normalize();
  return base.add(axis.multiplyScalar(Number(offsetMm) || 0));
}
