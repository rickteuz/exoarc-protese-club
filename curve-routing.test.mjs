import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import {createPinRoute} from './curve-routing.mjs';

test('limits overshoot of a short span beside a much longer span',()=>{
  const points=[[0,0,0],[2,0,0],[2,0,20]].map(p=>new THREE.Vector3(...p));
  const route=createPinRoute(points),old=new THREE.CatmullRomCurve3(points,false,'centripetal');
  let next=0,previous=0;
  for(let i=0;i<=200;i++){
    const t=i/400;
    next=Math.max(next,Math.abs(route.getPoint(t).z));
    previous=Math.max(previous,Math.abs(old.getPoint(t).z));
  }
  assert(next<previous*.6,`new overshoot ${next} should be smaller than ${previous}`);
  assert(route.getPoint(.5).distanceTo(points[1])<1e-10,'route must go through middle pin');
});

test('maintains a continuous tangent through a middle pin',()=>{
  const points=[[0,0,0],[7,1,0],[8,1,10]].map(p=>new THREE.Vector3(...p)),route=createPinRoute(points);
  const pin=route.getPoint(.5),before=pin.clone().sub(route.getPoint(.5-1e-5)).normalize(),after=route.getPoint(.5+1e-5).sub(pin).normalize();
  assert(before.dot(after)>.9999);
});

test('rejects a route that doubles back through the same span',()=>{
  const points=[[0,0,0],[5,0,0],[0,0,0]].map(p=>new THREE.Vector3(...p));
  assert.throws(()=>createPinRoute(points),/volta sobre si/);
});
