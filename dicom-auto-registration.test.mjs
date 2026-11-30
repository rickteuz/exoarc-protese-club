import test from 'node:test';
import assert from 'node:assert/strict';
import {alignClouds,extractDenseCloud,transformPoint} from './dicom-auto-registration.mjs';
const source=Array.from({length:320},(_,i)=>{const t=i*.117;return [20*Math.cos(t),13*Math.sin(t),3*Math.sin(2*t)+i*.012];});
test('automatically recovers a displaced, rotated asymmetric surface with scale fixed',()=>{
  const angle=.43,c=Math.cos(angle),s=Math.sin(angle);
  const expected=[c,s,0,0,-s,c,0,0,0,0,1,0,27,-35,18,1];
  const target=source.map(p=>transformPoint(p,expected));
  const original=structuredClone(source);
  const result=alignClouds(source,target);
  assert.equal(result.ok,true);
  const rms=Math.sqrt(source.reduce((sum,p,i)=>sum+transformPoint(p,result.matrix).reduce((a,n,k)=>a+(n-target[i][k])**2,0),0)/source.length);
  assert(rms<.1,`paired phantom RMS ${rms}`);assert.deepEqual(source,original);
});
test('refuses missing/degenerate data instead of guessing a clinical position',()=>{
  assert.equal(alignClouds([],[]).ok,false);
  assert.equal(alignClouds([[1,2,3]],[[0,0,0]]).ok,false);
  assert.equal(alignClouds(Array.from({length:100},(_,i)=>[i,0,0]),source).ok,false);
});
test('rejects an upside-down fit when source arches and DICOM provide a superior direction',()=>{
  const flip=[1,0,0,0,0,-1,0,0,0,0,-1,0,0,0,0,1],target=source.map(p=>transformPoint(p,flip));
  assert.equal(alignClouds(source,target,{initialMatrices:[flip],sourceUp:[0,0,1],targetUp:[0,0,1]}).ok,false);
});
test('dense cloud uses acquired voxel spacing and leaves original data untouched',()=>{
  const dimensions=[16,16,16],pixels=Uint16Array.from({length:4096},(_,i)=>i%16>5&&i%16<10?2000:0),before=pixels.slice();
  const volume={dimensions,spacing:[.4,.7,1.2],pixels,slope:new Float32Array(16).fill(1),intercept:new Float32Array(16)};
  const result=extractDenseCloud(volume,{stride:1,threshold:1000});
  assert(result.points.length>0);assert(result.points.some(p=>Math.abs(p[0]-(5.5*.4-16*.4/2))<1e-8));
  assert.deepEqual(pixels,before);
});
