import test from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, BufferAttribute } from './geometry-deps/node_modules/three/build/three.module.js';
import { analyzeScanGeometry } from './scan-analysis.mjs';

test('maps an uploaded triangular scan and reports precision metadata',()=>{
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(new Float32Array([0,0,0,10,0,0,0,10,0]),3));
  const result=analyzeScanGeometry(g);
  assert.equal(result.valid,true); assert.equal(result.triangles,1); assert.equal(result.referenceWasSampled,false); assert(result.totalSurfaceAreaMm2>49);
});

test('rejects degenerate uploaded scans before planning',()=>{
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(new Float32Array([0,0,0,1,0,0,2,0,0]),3));
  assert.throws(()=>analyzeScanGeometry(g),/triângulo\(s\) degenerado/);
});
