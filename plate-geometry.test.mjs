import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import {STLExporter} from './geometry-deps/node_modules/three/examples/jsm/exporters/STLExporter.js';
import {STLLoader} from './geometry-deps/node_modules/three/examples/jsm/loaders/STLLoader.js';
import {generatePlate} from './plate-geometry.mjs';
const input={points:[-15,0,15].map(x=>({position:[x,0,0],normal:[0,1,0],role:'fixation'})),width:5,thickness:2,hole:3,offset:1,supportHeight:4};
test('Closed plate, through-holes, nominal thickness and binary STL round-trip',async()=>{
 const r=await generatePlate(input);assert.equal(r.components,1);assert(r.volume>0);assert(r.vertices.every(Number.isFinite));
 assert.equal(r.audit.edgeSafety.status,'pass');
 assert.equal(r.audit.edgeSafety.requiredRadiusMm,.30);
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(r.vertices,3));geometry.setIndex(new THREE.BufferAttribute(r.indices,1));geometry.computeBoundingBox();assert(Math.abs(geometry.boundingBox.min.y-1)<1e-5);assert(Math.abs(geometry.boundingBox.max.y-3)<1e-5);
 // Every undirected edge is used exactly twice.
 const edges=new Map();for(let i=0;i<r.indices.length;i+=3)for(let j=0;j<3;j++){const a=r.indices[i+j],b=r.indices[i+(j+1)%3],key=[Math.min(a,b),Math.max(a,b)].join(':');edges.set(key,(edges.get(key)||0)+1);}assert([...edges.values()].every(n=>n===2));
 const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));mesh.updateMatrixWorld(true);
 const ray=new THREE.Raycaster(new THREE.Vector3(0,20,0),new THREE.Vector3(0,-1,0));assert.equal(ray.intersectObject(mesh).length,0,'Centre of hole must be empty');
 ray.ray.origin.set(2,20,0);assert(ray.intersectObject(mesh).length>0,'Material must remain outside hole');
 const stl=new STLExporter().parse(mesh,{binary:true});const decoded=new STLLoader().parse(stl.buffer.slice(stl.byteOffset,stl.byteOffset+stl.byteLength));decoded.computeBoundingBox();assert.equal(decoded.attributes.position.count/3,r.triangles);assert(decoded.boundingBox.min.distanceTo(geometry.boundingBox.min)<1e-5);assert(decoded.boundingBox.max.distanceTo(geometry.boundingBox.max)<1e-5);
 const supports=await generatePlate({...input,points:input.points.map(p=>({...p,role:'support'}))});assert(supports.volume>r.volume);assert.equal(supports.components,1);
});
test('Reject invalid wall dimensions and coincident anchors',async()=>{
 await assert.rejects(generatePlate({...input,hole:6}));
 await assert.rejects(generatePlate({...input,points:[input.points[0],input.points[0]]}));
});
test('keeps generating when the provisional mini-pillar contract is dimensionally inconsistent',async()=>{
 const points=input.points.map((point,index)=>index===1?{...point,prostheticConnector:{height:3,baseDiameter:6,topDiameter:5.4,miniPillar:{outerDimensionMm:5,outerDimensionReference:'circumference',centralBoreMm:2.5,wallThicknessMm:1.5}}}:point);
 const result=await generatePlate({...input,points});
 assert.equal(result.components,1);
 assert(result.validationWarnings.some(message=>message.includes('furo central')));
});
test('builds independent mini-pillar fixators at chosen route locations',async()=>{
 const base=await generatePlate(input);
 const result=await generatePlate({...input,miniPillars:[{id:1,t:.25,height:3,baseDiameter:6,topDiameter:5.4},{id:2,t:.75,height:3,baseDiameter:6,topDiameter:5.4}]});
 assert.equal(result.components,1);
 assert.equal(result.miniPillarSeats.length,2);
 assert(result.volume>base.volume);
 assert(result.miniPillarSeats[0].position[0]<result.miniPillarSeats[1].position[0]);
 assert(result.validationWarnings.some(message=>message.includes('provisórias')));
});
test('routes the bar through mini pillars placed on anatomy before generation',async()=>{
 const pillar={id:17,position:[-7.5,0,7],normal:[0,1,0],height:3,baseDiameter:6,topDiameter:5.4};
 const result=await generatePlate({...input,miniPillars:[pillar]});
 assert.equal(result.components,1);
 assert.equal(result.screwSeats.length,3,'mini pillar must not create another screw hole');
 assert.equal(result.miniPillarSeats.length,1);
 assert.deepEqual(result.miniPillarSeats[0].anchorPosition,pillar.position);
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(result.vertices,3));geometry.setIndex(new THREE.BufferAttribute(result.indices,1));
 const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));mesh.updateMatrixWorld(true);
 const ray=(x,z)=>new THREE.Raycaster(new THREE.Vector3(x,20,z),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length;
 assert(ray(-7.5,7)>0,'bar and cup must reach the selected mini-pillar location');
 assert(ray(-11,3.5)>0,'the connecting bar must bend toward the selected location');
 assert.equal(ray(-7.5,12),0,'bar must follow the chosen detour instead of filling the region beside it');
});
test('joins alternating screws and mini pillars around a U-shaped arch',async()=>{
 const onArch=angle=>[25*Math.cos(angle),0,25*Math.sin(angle)];
 const points=[0,Math.PI/4,Math.PI/2,3*Math.PI/4,Math.PI].map(angle=>({position:onArch(angle),normal:[0,1,0],role:'fixation'}));
 const miniPillars=[Math.PI/8,3*Math.PI/8,5*Math.PI/8,7*Math.PI/8].map((angle,index)=>({id:index+1,position:onArch(angle),normal:[0,1,0],height:3,baseDiameter:6,topDiameter:5.4}));
 const result=await generatePlate({...input,points,miniPillars,width:4,hole:2.4,washerOuter:5,washerHeight:.8});
 assert.equal(result.components,1);
 assert.equal(result.screwSeats.length,5);
 assert.equal(result.miniPillarSeats.length,4);
 assert(result.audit.closed);
});
test('adjusts the chosen span vertically while keeping the screw seats fixed',async()=>{
 const base=await generatePlate(input);
 const lifted=await generatePlate({...input,spanVerticalMm:[.5,0]});
 assert.deepEqual(lifted.screwSeats,base.screwSeats);
 const meshFor=result=>{const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(result.vertices,3));geometry.setIndex(new THREE.BufferAttribute(result.indices,1));return new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));};
 const ray=new THREE.Raycaster(new THREE.Vector3(-7.5,20,0),new THREE.Vector3(0,-1,0));
 const a=ray.intersectObject(meshFor(base))[0].point.y,b=ray.intersectObject(meshFor(lifted))[0].point.y;
 assert(b-a>.3,'the edited span should move upward');
  const nearPin=(mesh,x)=>new THREE.Raycaster(new THREE.Vector3(x,20,0),new THREE.Vector3(0,-1,0)).intersectObject(mesh)[0].point.y;
  const baseMesh=meshFor(base),liftedMesh=meshFor(lifted);
  assert(Math.abs(nearPin(liftedMesh,-13)-nearPin(baseMesh,-13))<.08,'vertical edit must fade before the washer');
});
test('limits a vertical adjustment to the selected interval',async()=>{
 const base=await generatePlate(input);
 const edited=await generatePlate({...input,spanVerticalMm:[.5,0],spanRanges:[[.2,.8],null]});
 assert.deepEqual(edited.screwSeats,base.screwSeats);
 const meshFor=r=>{const g=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(r.vertices,3));g.setIndex(new THREE.BufferAttribute(r.indices,1));return new THREE.Mesh(g,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));};
 const a=meshFor(base),b=meshFor(edited);
 const height=(mesh,x)=>new THREE.Raycaster(new THREE.Vector3(x,20,0),new THREE.Vector3(0,-1,0)).intersectObject(mesh)[0].point.y;
 assert(height(b,-7.5)-height(a,-7.5)>.3,'selection midpoint should move');
 assert(Math.abs(height(b,7.5)-height(a,7.5))<.01,'other span should remain fixed');
 await assert.rejects(generatePlate({...input,spanRanges:[[.5,.51],null]}),/dois pontos/);
});

test('rounds the bore mouths and the washer-to-bar transitions in the mesh',async()=>{
  const result=await generatePlate({...input,washerOuter:6,washerHeight:.8});
  const g=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(result.vertices,3));
  g.setIndex(new THREE.BufferAttribute(result.indices,1));
  const mesh=new THREE.Mesh(g,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  const wallRadius=y=>new THREE.Raycaster(new THREE.Vector3(0,y,0),new THREE.Vector3(0,0,1)).intersectObject(mesh)[0].distance;
  assert(Math.abs(wallRadius(2)-1.5)<.01,'retain the nominal cylindrical bore');
  assert(wallRadius(1.01)>1.57,'round the lower mouth outward');
  assert(wallRadius(3.19)>1.57,'round the upper mouth outward');
  assert(wallRadius(3.19)>1.85,'create a countersink chamfer for the screw head at the washer rim');
  const sectionY=x=>new THREE.Raycaster(new THREE.Vector3(x,10,0),new THREE.Vector3(0,-1,0)).intersectObject(mesh)[0].point.y;
  assert(sectionY(2.9)>3.03,'retain the raised washer face');
  assert(sectionY(3.5)>3.05,'blend the raised washer into the bar beyond its radius');
  assert(Math.abs(sectionY(6)-3)<.01,'retain the bar height away from the join');
  assert(result.approximation.washerStandard.countersink.depthMm>0,'report the washer countersink dimensions');
  assert(result.audit.closed);
});

test('reports the exterior screw seat independently of the preview screw dimensions',async()=>{
  const points=input.points.map(p=>({...p,diameter:2.4,headHeight:1.2}));
  const options={...input,points,washerOuter:6,washerHeight:.8};
  const plate=await generatePlate(options);
  const changed=await generatePlate({...options,points:points.map(p=>({...p,diameter:4,headHeight:3}))});
  assert.deepEqual(changed.vertices,plate.vertices);
  assert.deepEqual(changed.indices,plate.indices);
  assert.deepEqual(changed.screwSeats,plate.screwSeats);
  const {position,normal}=plate.screwSeats[1];
  assert(Math.abs(position[1]-3.2)<1e-8);
  assert.deepEqual(normal,[0,1,0]);
});

test('preserves an explicitly ordered U route without a cross-arch shortcut',async()=>{
 const points=[[-12,0,0],[-12,0,12],[12,0,12],[12,0,0]].map(position=>({position,normal:[0,1,0],role:'fixation'}));
 const before=JSON.stringify(points);
 const result=await generatePlate({...input,points,width:4,hole:2.4});
 assert.equal(JSON.stringify(points),before,'generation must not reorder input pins');
 const g=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(result.vertices,3));
 g.setIndex(new THREE.BufferAttribute(result.indices,1));
 const mesh=new THREE.Mesh(g,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));mesh.updateMatrixWorld();
 assert.equal(new THREE.Raycaster(new THREE.Vector3(0,20,0),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length,0,'no bar across the open side of U');
 assert(new THREE.Raycaster(new THREE.Vector3(-12,20,6),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length>0,'bar follows first consecutive pair');
});
