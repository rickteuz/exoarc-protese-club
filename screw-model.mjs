import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';

/**
 * Fits the manufacturer BMF24 mesh to the selected screw dimensions and
 * places the top of its head at the local washer face (Y = 0).
 *
 * The source STL is authored with the head above its origin. If that origin
 * is placed on the washer, the complete head floats above it. We translate
 * the mesh so its highest head point is coplanar with the washer face; no
 * geometry is added and no dimensional parameter is changed.
 */
export function fitBmf24Geometry(source,length,diameter,sourceLength){
  const geometry=source.clone();
  geometry.applyMatrix4(new THREE.Matrix4().set(0,-1,0,0,1,0,0,1.422,0,0,1,0,0,0,0,1));
  const positions=geometry.attributes.position;
  const radialScale=(Number(diameter)||2.4)/2.4;
  const lengthScale=(Number(length)||12)/sourceLength;
  for(let i=0;i<positions.count;i++){
    const x=positions.getX(i)*radialScale;
    const y=positions.getY(i);
    const z=positions.getZ(i)*radialScale;
    positions.setXYZ(i,x,y<0?y*lengthScale:y,z);
  }
  positions.needsUpdate=true;
  geometry.computeVertexNormals();

  geometry.computeBoundingBox();
  const headTop=geometry.boundingBox.max.y;
  if(Number.isFinite(headTop))geometry.translate(0,-headTop,0);
  geometry.computeBoundingSphere();
  return geometry;
}
