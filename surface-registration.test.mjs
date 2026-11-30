import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const threeUrl=new URL('./geometry-deps/node_modules/three/build/three.module.js',import.meta.url).href;
const source=(await readFile(new URL('./surface-registration.mjs',import.meta.url),'utf8')).replace("from 'three'",`from '${threeUrl}'`);
const {fitRigidRegistration,calculatePairErrors}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const points=[[0,0,0],[10,0,0],[0,10,0],[0,0,10]];

test('recovers a known rigid rotation and translation without scale changes',()=>{
  const target=points.map(([x,y,z])=>[-y+20,x-7,z+3]);
  const result=fitRigidRegistration(points,target);
  assert.ok(result.maximum<1e-9);
  assert.ok(Math.abs(result.matrix.determinant()-1)<1e-9);
});
test('rejects collinear references in either image',()=>{
  const line=[[0,0,0],[1,0,0],[2,0,0]];
  assert.throws(()=>fitRigidRegistration(points.slice(0,3),line),/linha/);
  assert.throws(()=>fitRigidRegistration(line,points.slice(0,3)),/linha/);
});
test('rejects malformed or nonfinite coordinates in fitting and checking',()=>{
  for(const invalid of [null,[[NaN,0,0]],[[Infinity,0,0]],[[1,2]],[[1,2,'3']]]){
    assert.throws(()=>fitRigidRegistration(invalid,points));
    assert.throws(()=>calculatePairErrors(points,invalid));
  }
});
test('reports independent check error rather than fitting it away',()=>{
  const result=calculatePairErrors([[0,0,0],[0,0,0]],[[3,4,0],[0,0,0]]);
  assert.equal(result.maximum,5);
  assert.equal(result.mean,2.5);
  assert.ok(Math.abs(result.rms-Math.sqrt(12.5))<1e-12);
});
