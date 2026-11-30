import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import { createSurfaceProjector } from './surface-projector.mjs';
import { readFileSync } from 'node:fs';
import { STLLoader } from './geometry-deps/node_modules/three/examples/jsm/loaders/STLLoader.js';

// Deterministic comparison against a full triangle scan, including queries
// outside the scan and triangles with unequal sizes and orientations.
test('spatial index matches exhaustive closest-triangle distances',()=>{
  let seed=0x1234abcd;
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/0x100000000;};
  const coords=[];
  for(let i=0;i<180;i++){
    const x=random()*20-10,y=random()*8-4,z=random()*20-10;
    coords.push(x,y,z,x+.05+random()*2,y+random(),z,x,y+random(),z+.05+random()*2);
  }
  const positions=new Float32Array(coords),project=createSurfaceProjector(positions);
  const triangles=[];
  for(let i=0;i<positions.length;i+=9)triangles.push(new THREE.Triangle(
    new THREE.Vector3().fromArray(positions,i),new THREE.Vector3().fromArray(positions,i+3),new THREE.Vector3().fromArray(positions,i+6)));
  const closest=new THREE.Vector3();
  for(let i=0;i<500;i++){
    const point=new THREE.Vector3(random()*36-18,random()*24-12,random()*36-18);
    let expected=Infinity;
    for(const triangle of triangles)expected=Math.min(expected,triangle.closestPointToPoint(point,closest).distanceTo(point));
    const actual=project(point).distance;
    assert(Math.abs(actual-expected)<1e-9,`query ${i}: ${actual} versus ${expected}`);
  }
});

test('rejects non-finite triangle coordinates instead of returning an invalid projector',()=>{
  assert.throws(()=>createSurfaceProjector(new Float32Array([0,0,0,1,0,0,0,NaN,1])),/coordenadas não finitas/i);
});

test('real scan spatial queries agree with a full triangle scan',{skip:!process.env.TEST_STL},()=>{
  const bytes=readFileSync(process.env.TEST_STL);
  const geometry=new STLLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  const positions=geometry.getAttribute('position').array,project=createSurfaceProjector(positions);
  geometry.computeBoundingBox();
  const box=geometry.boundingBox,center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
  const triangle=new THREE.Triangle(),closest=new THREE.Vector3();
  for(const [x,y,z] of [[0,0,0],[.2,.1,.2],[-.25,.2,-.1],[.1,-.25,.3]]){
    const point=center.clone().add(new THREE.Vector3(x*size.x,y*size.y,z*size.z));
    let expected=Infinity;
    for(let i=0;i<positions.length;i+=9){
      triangle.a.fromArray(positions,i);triangle.b.fromArray(positions,i+3);triangle.c.fromArray(positions,i+6);
      if(triangle.getArea()<1e-12)continue;
      expected=Math.min(expected,triangle.closestPointToPoint(point,closest).distanceTo(point));
    }
    assert(Math.abs(project(point).distance-expected)<1e-8);
  }
});
