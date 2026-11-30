import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
export function surfacePose(parentMatrix,worldPoint,worldNormal) {
  if(![...parentMatrix.elements,...worldPoint.toArray(),...worldNormal.toArray()].every(Number.isFinite)||worldNormal.lengthSq()<.5)throw Error('Posição de superfície inválida.');
  const position=worldPoint.clone().applyMatrix4(parentMatrix.clone().invert());
  const parentRotation=new THREE.Quaternion().setFromRotationMatrix(parentMatrix);
  const orientation=parentRotation.invert().multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),worldNormal.clone().normalize()));
  return {position,orientation};
}
