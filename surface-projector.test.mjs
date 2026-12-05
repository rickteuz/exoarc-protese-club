import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import {createSurfaceProjector} from './surface-projector.mjs';

test('detects a scan triangle piercing the interior of a bar face',()=>{
  const project=createSurfaceProjector(new Float32Array([-.1,-1,0,.1,-1,0,0,1,0]));
  const vertices=new Float32Array([-3,0,-3,3,0,-3,0,0,3]),indices=[0,1,2];
  assert.deepEqual(project.firstCrossing(vertices,indices,[0,0,5]),null);
  const hit=project.firstCrossing(vertices,indices);
  assert(hit&&Math.abs(hit[0])<=.1&&hit[1]===0&&hit[2]===0);
});

test('skips an exempt sleeve crossing but still finds a later bar crossing',()=>{
  const project=createSurfaceProjector(new Float32Array([
    -3,-1,0,-3,1,0,-2.9,0,0,
    3,-1,0,3,1,0,3.1,0,0,
  ]));
  const vertices=new Float32Array([
    -4,0,-1,-2,0,-1,-3,0,1,
    2,0,-1,4,0,-1,3,0,1,
  ]);
  const hits=project.crossingPoints(vertices,[0,1,2,3,4,5],[0,0,0],1,point=>point[0]>0);
  assert.equal(hits.length,1);
  assert(hits[0][0]>0);
});

test('directional fit ignores a closer neighboring face and reports uncovered scan areas',()=>{
  const projector=createSurfaceProjector(new Float32Array([
    -2,0,-2, 2,0,-2, 0,0,2,
    .1,1,-1, .1,3,0, .1,1,1,
  ]));
  const normal=new THREE.Vector3(0,1,0),query=new THREE.Vector3(0,2,0);
  assert(projector(query,normal).point.x>0,'nearest point is on the neighboring wall');
  assert.deepEqual(projector.alongNormal(query,normal,3).point.toArray(),[0,0,0]);
  assert.equal(projector.alongNormal(query,normal,1),null);
  assert.equal(projector.alongNormal(new THREE.Vector3(3,2,0),normal,3),null);
});
test('projects onto triangle interiors and keeps projection inside scan boundaries',()=>{
 const project=createSurfaceProjector(new Float32Array([0,0,0, 10,0,0, 0,10,0]));
 assert.deepEqual(project(new THREE.Vector3(2,3,4)).point.toArray(),[2,3,0]);
 const edge=project(new THREE.Vector3(20,0,0));
 assert.deepEqual(edge.point.toArray(),[10,0,0]);
 assert.equal(edge.distance,10);
});
test('retains a narrow raised feature and chooses the reference-facing normal',()=>{
 const project=createSurfaceProjector(new Float32Array([0,0,0, 1,0,2, 2,0,0]));
 const hit=project(new THREE.Vector3(1,1,1.5),new THREE.Vector3(0,1,0));
 assert(hit.point.distanceTo(new THREE.Vector3(1,0,1.5))<1e-8);
 assert(hit.normal.y>.999);
});
