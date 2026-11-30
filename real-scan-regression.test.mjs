import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import {STLLoader} from './geometry-deps/node_modules/three/examples/jsm/loaders/STLLoader.js';
import {createSurfaceProjector} from './surface-projector.mjs';
import {generatePlate} from './plate-geometry.mjs';
import Module from './geometry-deps/node_modules/manifold-3d/manifold.js';
import {auditMesh} from './mesh-audit.mjs';
import {repairQuantizedDegenerateFaces} from './mesh-cleanup.mjs';

// Reproducible engineering fixture only: locations are not clinical advice.
test('generates an auditable three-pin study on the reference STL',{skip:!process.env.TEST_STL,timeout:120000},async()=>{
  const bytes=readFileSync(process.env.TEST_STL);
  const scan=new STLLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  const positions=scan.getAttribute('position').array;
  const normals=scan.getAttribute('normal').array;
  const project=createSurfaceProjector(positions);
  const points=[[20,20],[15,8],[8,-5]].map(([x,y])=>{
    const hit=project.alongNormal(new THREE.Vector3(x,y,30),new THREE.Vector3(0,0,1),35);
    assert(hit,`scan surface missing near ${x},${y}`);
    const n=hit.normal.clone();if(n.z<0)n.negate();
    return {position:hit.point.toArray(),normal:n.toArray(),role:'fixation'};
  });
  const result=await generatePlate({points,width:4,thickness:1.5,hole:2.4,offset:.12,
    supportHeight:0,washerOuter:5,washerHeight:.8,tolerance:.02,debugGeometry:true,
    surface:{positions,normals,triangles:positions}});
  assert(result.audit.closed,'study mesh must be closed');
  assert.equal(result.components,1,'study mesh must be connected');
  assert(result.vertices.every(Number.isFinite),'study mesh coordinates must be finite');
  assert(result.construction?.method,'construction method must be recorded');
  const resultGeometry=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(result.vertices,3));
  resultGeometry.setIndex(new THREE.BufferAttribute(result.indices,1));
  const resultMesh=new THREE.Mesh(resultGeometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  const middle=new THREE.Vector3(...points[1].position),normal=new THREE.Vector3(...points[1].normal);
  const along=new THREE.Vector3(...points[2].position).sub(middle).normalize(),samples=[];
  for(let distance=3;distance<=8;distance+=.5){
    const probe=middle.clone().addScaledVector(along,distance),origin=probe.clone().addScaledVector(normal,10);
    const hits=new THREE.Raycaster(origin,normal.clone().negate()).intersectObject(resultMesh);
    const surface=project.alongNormal(probe,normal,12);
    if(hits.length&&surface)samples.push({distanceMm:distance,topToScanMm:hits[0].point.clone().sub(surface.point).dot(normal)});
  }
  assert(samples.length>=5,'central span must be available for local profile measurements');
  console.log(JSON.stringify({fixture:'sampled profile after middle pin (diagnostic only)',samples}));
  // Record where face-angle candidates occur without treating them as proven
  // clinically sharp edges; tessellation and Boolean seams can produce them.
  const edges=new Map(),sharpByRegion={pin1:0,pin2:0,pin3:0,between:0};
  const vertices=result.vertices,triangle=new THREE.Triangle();
  for(let i=0;i<result.indices.length;i+=3){
    const ids=[result.indices[i],result.indices[i+1],result.indices[i+2]];
    triangle.a.fromArray(vertices,ids[0]*3);triangle.b.fromArray(vertices,ids[1]*3);triangle.c.fromArray(vertices,ids[2]*3);
    const normal=triangle.getNormal(new THREE.Vector3());
    for(let e=0;e<3;e++){
      const a=ids[e],b=ids[(e+1)%3],key=Math.min(a,b)+':'+Math.max(a,b),prev=edges.get(key);
      if(!prev){edges.set(key,normal);continue;}
      if(normal.dot(prev)>Math.cos(Math.PI/3))continue;
      const p=new THREE.Vector3().fromArray(vertices,a*3),q=new THREE.Vector3().fromArray(vertices,b*3);
      if(p.distanceTo(q)<.15)continue;
      const midpoint=p.add(q).multiplyScalar(.5),distances=points.map(pin=>midpoint.distanceTo(new THREE.Vector3(...pin.position)));
      const nearest=Math.min(...distances),index=distances.indexOf(nearest);
      sharpByRegion[nearest<3.5?`pin${index+1}`:'between']++;
    }
  }
  console.log(JSON.stringify({fixture:'reference STL, synthetic pins',points,method:result.construction,
    crossingDetected:result.surfaceCrossingPoint!==null,sharpEdges:result.audit.sharpEdges,sharpByRegion,vertices:result.vertices.length/3,triangles:result.triangles}));
  const withoutWashers=await generatePlate({points,width:4,thickness:1.5,hole:2.4,offset:.12,
    supportHeight:0,washerOuter:5,washerHeight:0,tolerance:.02,
    surface:{positions,normals,triangles:positions}});
  assert(withoutWashers.audit.closed);
  console.log(JSON.stringify({fixture:'same scan and pins without washer profile',sharpEdges:withoutWashers.audit.sharpEdges,
    method:withoutWashers.construction,crossingDetected:withoutWashers.surfaceCrossingPoint!==null}));
  const finer=await generatePlate({points,width:4,thickness:1.5,hole:2.4,offset:.12,
    supportHeight:0,washerOuter:5,washerHeight:.8,tolerance:.005,
    surface:{positions,normals,triangles:positions}});
  assert(finer.audit.closed);
  console.log(JSON.stringify({fixture:'same scan and pins with finer tessellation',sharpEdges:finer.audit.sharpEdges,
    method:finer.construction,crossingDetected:finer.surfaceCrossingPoint!==null}));
  for(const degrees of [-20,20]){
    const altered=points.map((p,i)=>i===1?{...p,normal:new THREE.Vector3(...p.normal).applyAxisAngle(new THREE.Vector3(0,1,0),degrees*Math.PI/180).toArray()}:p);
    const candidate=await generatePlate({points:altered,width:4,thickness:1.5,hole:2.4,offset:.12,
      supportHeight:0,washerOuter:5,washerHeight:.8,tolerance:.02,surface:{positions,normals,triangles:positions}});
    assert(candidate.audit.closed,`mesh must remain closed at middle-pin rotation ${degrees}`);
    if(degrees===-20)assert(candidate.surfaceCrossingPoint,'known stress configuration must report its detected intersection');
    console.log(JSON.stringify({fixture:'middle pin tilted for stress test',degrees,sharpEdges:candidate.audit.sharpEdges,
      crossingDetected:candidate.surfaceCrossingPoint!==null,method:candidate.construction}));
  }
  // Experimental only: compare unrestricted smoothing; do not ship it into
  // the generator without independently checking fit and dimensional changes.
  const engine=await Module();engine.setup();
  const original=new engine.Manifold(new engine.Mesh({numProp:3,vertProperties:result.vertices,triVerts:result.indices}));
  const smooth=original.smoothOut(180,1),candidate=smooth.refineToTolerance(.05);
  try{
    const m=candidate.getMesh(),v=new Float32Array(m.numVert*3);
    for(let i=0;i<m.numVert;i++)v.set(m.vertProperties.slice(i*m.numProp,i*m.numProp+3),i*3);
    const idx=repairQuantizedDegenerateFaces(v,new Uint32Array(m.triVerts)),a=auditMesh(v,idx);
    const originalTriangles=new Float32Array(result.indices.length*3);
    for(let i=0;i<result.indices.length;i++)originalTriangles.set(result.vertices.subarray(result.indices[i]*3,result.indices[i]*3+3),i*3);
    const reference=createSurfaceProjector(originalTriangles);
    let sampledDeviation=0;
    for(let i=0;i<v.length;i+=Math.max(3,Math.ceil(v.length/9000/3)*3))sampledDeviation=Math.max(sampledDeviation,reference(new THREE.Vector3().fromArray(v,i)).distance);
    console.log(JSON.stringify({fixture:'experimental unrestricted smoothing - not applied',sharpEdges:a.sharpEdges,
      sampledDeviationMm:sampledDeviation,crossingDetected:project.firstCrossing(v,idx)!==null,triangles:idx.length/3}));
  }finally{candidate.delete();smooth.delete();original.delete();}
});
