import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import {STLLoader} from './geometry-deps/node_modules/three/examples/jsm/loaders/STLLoader.js';
import {generatePlate} from './plate-geometry.mjs';

test('compares route variants on the saved user planning case',{skip:!process.env.TEST_STL||!process.env.TEST_PLAN,timeout:120000},async()=>{
  const bytes=readFileSync(process.env.TEST_STL),report=JSON.parse(readFileSync(process.env.TEST_PLAN,'utf8'));
  const scan=new STLLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  scan.computeVertexNormals();
  const position=scan.getAttribute('position'),normal=scan.getAttribute('normal'),stride=Math.max(1,Math.ceil(position.count/100000)),p=[],n=[];
  for(let i=0;i<position.count;i+=stride){p.push(position.getX(i),position.getY(i),position.getZ(i));n.push(normal.getX(i),normal.getY(i),normal.getZ(i));}
  const surface={positions:new Float32Array(p),normals:new Float32Array(n),triangles:new Float32Array(position.array)};
  const params={...report.parameters,surface,debugGeometry:true};
  const results=[];
  const routes=[{legacy:true},{legacy:false},...(process.env.TEST_SWEEP==='1'?[.05,.10,.15,.25,.30].map(ratio=>({legacy:false,ratio})):[])];
  for(const {legacy,ratio} of routes){
    const result=await generatePlate({...params,debugLegacyRoute:legacy,...(ratio!==undefined?{debugHandleRatio:ratio}:{})});
    assert(result.audit.closed);assert.equal(result.components,1);
    const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(result.vertices,3));
    geometry.setIndex(new THREE.BufferAttribute(result.indices,1));
    const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
    const pin=params.points[1],next=params.points[2],center=new THREE.Vector3(...pin.position),axis=new THREE.Vector3(...pin.normal);
    const dir=new THREE.Vector3(...next.position).sub(center).normalize(),samples=[];
    for(let d=3;d<=10;d+=.5){
      const origin=center.clone().addScaledVector(dir,d).addScaledVector(axis,10);
      const hit=new THREE.Raycaster(origin,axis.clone().negate()).intersectObject(mesh)[0];
      if(hit)samples.push({d,position:hit.point.toArray()});
    }
    const start=samples.find(s=>s.d===5),end=samples.find(s=>s.d===10),near=samples.find(s=>s.d===3);
    const baseline=start&&end&&near?new THREE.Vector3(...start.position).addScaledVector(new THREE.Vector3(...end.position).sub(new THREE.Vector3(...start.position)),(near.d-start.d)/(end.d-start.d)):null;
    const localDeviationMm=baseline?new THREE.Vector3(...near.position).sub(baseline).dot(axis):null;
    results.push({legacy,localDeviationMm,sharpEdges:result.audit.sharpEdges.count});
    console.log(JSON.stringify({fixture:'saved user case',route:legacy?'legacy':`bounded ${ratio??.15}`,
      crossingDetected:result.surfaceCrossingPoint!==null,sharpEdges:result.audit.sharpEdges.count,
      method:result.construction.method,localDeviationMm,profileSamples:samples}));
  }
  if(process.env.TEST_EXPECT_REDUCTION==='1'){
    assert(results.every(r=>Number.isFinite(r.localDeviationMm)),'the two profile measurements must be available');
    assert(Math.abs(results[1].localDeviationMm)<Math.abs(results[0].localDeviationMm)-.02,'bounded route must reduce the sampled bulge');
  }
});
