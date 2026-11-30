import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import {surfacePose} from './pin-positioning.mjs';
import {auditMesh} from './mesh-audit.mjs';
import {generatePlate} from './plate-geometry.mjs';

test('Reposition on articulated jaw preserves world position and surface orientation',()=>{
  for(const angle of [0,12,28,35]){
    const parent=new THREE.Matrix4().compose(new THREE.Vector3(4,30,-25),new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),THREE.MathUtils.degToRad(angle)),new THREE.Vector3(1,1,1));
    const point=new THREE.Vector3(12.123456,4.987654,25.345678),normal=new THREE.Vector3(.3,.8,.1).normalize();
    const pose=surfacePose(parent,point,normal);
    assert(pose.position.clone().applyMatrix4(parent).distanceTo(point)<1e-10);
    const recovered=new THREE.Vector3(0,1,0).applyQuaternion(pose.orientation).transformDirection(parent);
    assert(recovered.distanceTo(normal)<1e-10);
    const before=pose.position.toArray();
    const reopened=new THREE.Matrix4().makeRotationX(.6);
    pose.position.clone().applyMatrix4(reopened);
    assert.deepEqual(pose.position.toArray(),before,'Display articulation must not mutate local manufacturing coordinates');
  }
  assert.throws(()=>surfacePose(new THREE.Matrix4(),new THREE.Vector3(NaN,0,0),new THREE.Vector3(0,1,0)));
});

test('Audit rejects holes, reversed triangles, invalid coordinates and zero-area faces',()=>{
  const vertices=new Float32Array([0,0,0, 1,0,0, 0,1,0, 0,0,1]);
  const faces=new Uint32Array([0,2,1, 0,1,3, 0,3,2, 1,2,3]);
  const audit=auditMesh(vertices,faces);
  assert(Math.abs(audit.signedVolumeMm3-1/6)<1e-12);
  assert.deepEqual(audit.boundsMm.size,[1,1,1]);
  assert.equal(audit.sharpEdges.count,6);
  assert(Math.abs(audit.sharpEdges.longestEdgeMm-Math.SQRT2)<1e-12);
  assert.throws(()=>auditMesh(vertices,faces.slice(3)));
  const flipped=faces.slice();[flipped[0],flipped[1]]=[flipped[1],flipped[0]];
  assert.throws(()=>auditMesh(vertices,flipped));
  const invalid=vertices.slice();invalid[1]=NaN;assert.throws(()=>auditMesh(invalid,faces));
  assert.throws(()=>auditMesh(vertices,new Uint32Array([0,0,1])));
});

test('Curved structure respects selected circular discretization and survives fine resolution',async()=>{
  const points=Array.from({length:7},(_,i)=>{const a=-1.2+i*.4;return {position:[25*Math.sin(a),2*Math.sin(a*2),25*Math.cos(a)],normal:[Math.sin(a),0,Math.cos(a)],role:i%2?'support':'fixation'};});
  const input={points,width:5,thickness:1.8,hole:3,offset:1,supportHeight:4};
  const coarse=await generatePlate({...input,tolerance:.05});
  const fine=await generatePlate({...input,tolerance:.005});
  assert.equal(fine.components,1);assert.equal(fine.audit.invalidEdges,0);
  assert(fine.approximation.circleSagittaMaxMm<=.005);
  assert(fine.approximation.sampledCurveDeviationMm<=.005);
  assert(fine.triangles>coarse.triangles);
  await assert.rejects(generatePlate({...input,tolerance:0}));
  await assert.rejects(generatePlate({...input,points:points.map(p=>({...p,normal:[0,0,0]}))}));
});

test('Generates closed manifold mesh on scanner-shifted uneven STL coordinates without degenerate Float32 faces',async()=>{
  const shift=[120,-80,450],positions=[],normals=[],triangles=[];
  const N=30;
  for(let y=0;y<=N;y++)for(let x=0;x<=N;x++){
    const px=(x-N/2)*2+shift[0],py=(y-N/2)*2+shift[1],r=Math.hypot((x-N/2)*2,(y-N/2)*2);
    positions.push(px,py,Math.sin(x*1.7)*Math.cos(y*1.7)*4+Math.exp(-((r-20)**2)/12)*6+shift[2]);
    normals.push(0,0,1);
  }
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const i00=(y*(N+1)+x)*3,i10=i00+3,i01=((y+1)*(N+1)+x)*3,i11=i01+3;
    const p00=positions.slice(i00,i00+3),p10=positions.slice(i10,i10+3),p01=positions.slice(i01,i01+3),p11=positions.slice(i11,i11+3);
    triangles.push(...p00,...p10,...p11,...p00,...p11,...p01);
  }
  const points=[
    {position:[118.54458,-99.32899,447.13473],normal:[0.033998,0.300837,0.953069],role:'fixation'},
    {position:[114.75336,-76.2311,451.17838],normal:[0.172049,0.177953,0.968882],role:'fixation'},
    {position:[102.30876,-93.56986,449.68427],normal:[-0.406647,0.29301,0.865322],role:'fixation'},
    {position:[115.1341,-92.50616,448.63236],normal:[-0.639405,-0.2952,0.709942],role:'fixation'},
    {position:[140.05864,-93.52126,452.22781],normal:[0.150808,-0.299186,0.942202],role:'support'},
  ];
  const result=await generatePlate({
    points,
    width:4,thickness:1.5,hole:3,offset:.2,tolerance:.05,supportHeight:4,washerOuter:5,washerHeight:.8,
    surface:{positions:new Float32Array(positions),normals:new Float32Array(normals),triangles:new Float32Array(triangles)},
  });
  assert.equal(result.components,1);
  assert.equal(result.audit.closed,true);
  assert.equal(result.audit.degenerateTriangles,0);
  assert.equal(result.audit.invalidEdges,0);
});
