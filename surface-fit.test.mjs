import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePlate } from './plate-geometry.mjs';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';

test('raises the contoured bar over a ridge taller than its nominal thickness',async()=>{
  const xs=[-12,-8,-4,0,4,8,12],zs=[-4,-2,0,2,4];
  const positions=[],normals=[],triangles=[];
  for(const z of zs)for(const x of xs){positions.push(x,x===0?3.2:0,z);normals.push(0,1,0);}
  const point=i=>positions.slice(i*3,i*3+3),stride=xs.length;
  for(let zi=0;zi<zs.length-1;zi++)for(let xi=0;xi<xs.length-1;xi++){
    const a=zi*stride+xi,b=a+1,c=a+stride,d=c+1;
    triangles.push(...point(a),...point(b),...point(d),...point(a),...point(d),...point(c));
  }
  const points=[-10,10].map(x=>({position:[x,0,0],normal:[0,1,0],role:'fixation'}));
  const result=await generatePlate({points,width:4,thickness:1.5,hole:2,offset:.2,
    supportHeight:0,washerOuter:5,washerHeight:.8,
    surface:{positions:new Float32Array(positions),normals:new Float32Array(normals),triangles:new Float32Array(triangles)}});
  assert(result.audit.boundsMm.max[1]>3.2,'the bar top must rise above the gingival ridge');
  assert.equal(result.surfaceCrossingPoint,null,'the fitted bar must not intersect the supplied gum surface');
});

test('rejects pins far beyond the coverage of the original scan',async()=>{
  const surface={positions:new Float32Array([-20,0,-10,20,0,-10,-20,0,10,20,0,10]),
    normals:new Float32Array([0,1,0,0,1,0,0,1,0,0,1,0]),
    triangles:new Float32Array([-20,0,-10,20,0,10,20,0,-10,-20,0,-10,-20,0,10,20,0,10])};
  const points=[[50,0,-8],[50,0,8]].map(position=>({position,normal:[0,1,0],role:'fixation'}));
  await assert.rejects(()=>generatePlate({points,surface,width:4,thickness:1.5,hole:2,offset:.12,
    supportHeight:0,washerOuter:5,washerHeight:.8}),/fora da área|cobertura/i);
});
test('places an independent mini pillar on a bar fitted to the scanned surface',async()=>{
  const surface={positions:new Float32Array([-20,0,-10,20,0,-10,-20,0,10,20,0,10]),
    normals:new Float32Array([0,1,0,0,1,0,0,1,0,0,1,0]),
    triangles:new Float32Array([-20,0,-10,20,0,10,20,0,-10,-20,0,-10,-20,0,10,20,0,10])};
  const points=[-8,8].map(x=>({position:[x,0,0],normal:[0,1,0],role:'fixation'}));
  const result=await generatePlate({points,surface,width:4,thickness:1.5,hole:2,offset:.3,supportHeight:0,washerOuter:5,washerHeight:.8,miniPillars:[{id:1,t:.5,height:3,baseDiameter:6,topDiameter:5.4}]});
  assert.equal(result.components,1);
  assert.equal(result.miniPillarSeats.length,1);
  assert(Math.abs(result.miniPillarSeats[0].position[0])<1);
});
test('fits the structure through a mini pillar placed away from the original screw path on the STL',async()=>{
  const surface={positions:new Float32Array([-20,0,-10,20,0,-10,-20,0,10,20,0,10]),
    normals:new Float32Array([0,1,0,0,1,0,0,1,0,0,1,0]),
    triangles:new Float32Array([-20,0,-10,20,0,10,20,0,-10,-20,0,-10,-20,0,10,20,0,10])};
  const points=[-8,8].map(x=>({position:[x,0,0],normal:[0,1,0],role:'fixation'}));
  const pillar={id:4,position:[0,0,6],normal:[0,1,0],height:3,baseDiameter:6,topDiameter:5.4};
  const result=await generatePlate({points,surface,surfaceFit:{enabled:true,source:'STL reference surface'},width:4,thickness:1.5,hole:2,offset:.3,supportHeight:0,washerOuter:5,washerHeight:.8,miniPillars:[pillar]});
  assert.equal(result.components,1);
  assert.equal(result.screwSeats.length,2);
  assert.equal(result.miniPillarSeats.length,1);
  assert(Math.abs(result.miniPillarSeats[0].anchorPosition[2]-6)<.1);
  assert(result.audit.boundsMm.max[2]>8,'the new route must bend through the placed pillar');
});

test('keeps a tilted two-pin seat above the scan and rounds its lower rim', async () => {
  const normal=[0,Math.sqrt(3)/2,.5];
  const points=[-6,6].map(x=>({position:[x,0,0],normal,role:'fixation'}));
  const surface={
    positions:new Float32Array([-20,0,-10,20,0,10]),
    normals:new Float32Array([0,1,0,0,1,0]),
    triangles:new Float32Array([-20,0,-10,20,0,10,20,0,-10,-20,0,-10,-20,0,10,20,0,10]),
  };
  const result=await generatePlate({points,surface,width:4,thickness:1.5,hole:2,offset:.12,
    supportHeight:0,washerOuter:5,washerHeight:.8});
  assert(result.audit.boundsMm.min[1]>=.119,`neither the tilted seats nor the bar may enter the flat scan: ${result.audit.boundsMm.min[1]}`);
  assert.equal(result.components,1);
  assert.equal(result.surfaceCrossingPoint,null);
  const n=new THREE.Vector3(...normal);
  for(const {position} of points){
    const center=new THREE.Vector3(...position);
    const local=[];
    for(let i=0;i<result.vertices.length;i+=3){
      const d=new THREE.Vector3().fromArray(result.vertices,i).sub(center);
      if(Math.sign(position[0])*d.x>0)local.push([d.dot(n),d.clone().addScaledVector(n,-d.dot(n)).length()]);
    }
    const bottom=Math.min(...local.map(([h])=>h));
    assert(!local.some(([h,r])=>h<bottom+.015&&r>2.10),'the outer edge must roll into the bottom, not form a sharp lip');
  }
});

test('bends only the chosen span on a flat STL while keeping the fixing holes in place', async () => {
  const points = [-12, 0, 12].map(x => ({ id: x + 13, position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation' }));
  const surface = {
    positions: new Float32Array([-20,0,-10,20,0,-10,-20,0,10,20,0,10]),
    normals: new Float32Array([0,1,0,0,1,0,0,1,0,0,1,0]),
    triangles: new Float32Array([-20,0,-10,20,0,10,20,0,-10,-20,0,-10,-20,0,10,20,0,10]),
  };
  const result = await generatePlate({points, surface, width:4, thickness:1.5, hole:2, offset:.2,
    supportHeight:0, washerOuter:5, washerHeight:.6, spanBendsMm:[2,0]});
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(result.vertices,3));
  geometry.setIndex(new THREE.BufferAttribute(result.indices,1));
  const mesh = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  const hit = (x,z) => new THREE.Raycaster(new THREE.Vector3(x,10,z),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length;
  assert(hit(-6,3), 'the edited span must reach toward the positive side');
  assert.equal(hit(6,3),0,'the neighboring span must not be bent');
  for (const x of [-12,0,12]) assert.equal(hit(x,0),0,'the fixing holes must stay open at their original centers');
  assert(result.audit.boundsMm.min[1]>=.199);
  assert.equal(result.components,1);
});

test('projects the bar onto the STL surface and adds concentric washers', async () => {
  const xs = [-20, -10, 0, 10, 20];
  const points = xs.map(x => ({ position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation' }));
  const positions = [];
  const normals = [];
  for (const x of [-24, -20, -10, 0, 10, 20, 24]) {
    positions.push(x, x === 0 ? 1 : 0, 0);
    normals.push(0, 1, 0);
  }
  const result = await generatePlate({
    points,
    width: 5,
    thickness: 1.8,
    hole: 3,
    offset: .2,
    supportHeight: 4,
    washerOuter: 5,
    washerHeight: .8,
    surface: { positions: new Float32Array(positions), normals: new Float32Array(normals) }
  });
  assert.equal(result.components, 1);
  assert(result.audit.boundsMm.min[1] >= .199);
  assert(result.audit.boundsMm.max[1] > 2.8, 'washer should rise above the bar');
});

test('reports per-pin STL surface anchors for phase 2 placement', async () => {
  const points = [-8, 8].map(x => ({position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation'}));
  const surface = {
    positions: new Float32Array([-20,0,-10,20,0,-10,-20,0,10,20,0,10]),
    normals: new Float32Array([0,1,0,0,1,0,0,1,0,0,1,0]),
    triangles: new Float32Array([-20,0,-10,20,0,10,20,0,-10,-20,0,-10,-20,0,10,20,0,10])
  };
  const result = await generatePlate({points, surface, surfaceFit: {enabled: true, source: 'STL reference surface'},
    width: 4, thickness: 1.5, hole: 2.4, offset: .2, supportHeight: 4, washerOuter: 5, washerHeight: .8});
  assert.equal(result.surfaceFit.enabled, true);
  assert.equal(result.surfaceFit.source, 'STL reference surface');
  assert.equal(result.surfaceFit.anchors.length, 2);
  assert(result.surfaceFit.anchors.every(anchor => anchor.projectionOffsetMm >= .2));
  assert(result.surfaceFit.anchors.every(anchor => anchor.normal[1] > .99));
  assert.equal(result.surfaceFit.clinicallyValidated, false);
});

test('does not silently generate an STL-fitted structure without its reference surface', async () => {
  const points = [-8, 8].map(x => ({position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation'}));
  await assert.rejects(() => generatePlate({points, surfaceFit: {enabled: true, source: 'STL reference surface'},
    width: 4, thickness: 1.5, hole: 2.4, offset: .2, supportHeight: 0, washerOuter: 5, washerHeight: .8}), /superfície.*STL/i);
});

test('uses original triangles rather than the decimated cloud and drills tall washers through',async()=>{
 const points=[-8,8].map(x=>({position:[x,0,0],normal:[0,1,0],role:'fixation'}));
 const result=await generatePlate({points,width:5,thickness:1.8,hole:3,offset:.2,supportHeight:0,washerOuter:5,washerHeight:4,
 surface:{positions:new Float32Array([-20,0,0,20,0,0]),normals:new Float32Array([0,1,0,0,1,0]),
 triangles:new Float32Array([-20,1,-10,20,1,10,20,1,-10,-20,1,-10,-20,1,10,20,1,10])}});
 assert(result.audit.boundsMm.min[1]>=1.199);
 const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(result.vertices,3));
 geometry.setIndex(new THREE.BufferAttribute(result.indices,1));
 const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));mesh.updateMatrixWorld();
 for(const x of [-8,8])assert.equal(new THREE.Raycaster(new THREE.Vector3(x,20,0),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length,0);
});

test('carves localized underside pockets over lateral cusps while staying flush to ridge',async()=>{
  const positions=[],normals=[],triangles=[];
  const xs=[-12,-6,0,6,12],zs=[-3,-1.6,0,1.6,3];
  for(const z of zs)for(const x of xs){
    const y=Math.abs(x)<7&&Math.abs(Math.abs(z)-1.6)<.1?.8:0;
    positions.push(x,y,z);normals.push(0,1,0);
  }
  const stride=xs.length;
  for(let zi=0;zi<zs.length-1;zi++)for(let xi=0;xi<xs.length-1;xi++){
    const a=zi*stride+xi,b=a+1,c=(zi+1)*stride+xi,d=c+1;
    const p=idx=>[positions[idx*3],positions[idx*3+1],positions[idx*3+2]];
    triangles.push(...p(a),...p(b),...p(d),...p(a),...p(d),...p(c));
  }
  const points=[{position:[-10,0,0],normal:[0,1,0],role:'fixation'},{position:[10,0,0],normal:[0,1,0],role:'fixation'}];
  const result=await generatePlate({
    points,width:4,thickness:1.5,hole:2.4,offset:.2,supportHeight:4,washerOuter:5,washerHeight:.6,
    surface:{positions:new Float32Array(positions),normals:new Float32Array(normals),triangles:new Float32Array(triangles)},
  });
  // Central ridge underside stays flush (~0.2 mm) while lateral cusp zone (|z| >= 1.2) is carved upward (>= 0.85 mm)
  let centerBotY=Infinity,lateralBotY=Infinity;
  for(let i=0;i<result.vertices.length;i+=3){
    const x=result.vertices[i],y=result.vertices[i+1],z=result.vertices[i+2];
    if(Math.abs(x)<=2&&y<1.1){
      if(Math.abs(z)<.5)centerBotY=Math.min(centerBotY,y);
      if(Math.abs(z)>=1.3&&Math.abs(z)<=1.8)lateralBotY=Math.min(lateralBotY,y);
    }
  }
  assert(centerBotY<=.35,`Central ridge underside should stay flush to gum (~0.2 mm), got ${centerBotY}`);
  assert(lateralBotY>=.85,`Lateral cusp zone should be carved into a vao (>=0.85 mm), got ${lateralBotY}`);
});

test('carves underside vao for localized STL bumps with smooth wave-free top and deepens via localReliefMm',async()=>{
  const positions=[],normals=[],triangles=[];
  const N=28;
  for(let y=0;y<=N;y++)for(let x=0;x<=N;x++){
    const px=(x-N/2)*1.2,pz=(y-N/2)*1.2;
    const ripple=Math.sin(x*1.9)*Math.cos(y*1.9)*.18;
    const bump=.7*Math.exp(-(px*px+pz*pz)/5);
    positions.push(px,ripple+bump,pz);normals.push(0,1,0);
  }
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const i00=(y*(N+1)+x)*3,i10=i00+3,i01=((y+1)*(N+1)+x)*3,i11=i01+3;
    const p=idx=>positions.slice(idx,idx+3);
    triangles.push(...p(i00),...p(i10),...p(i11),...p(i00),...p(i11),...p(i01));
  }
  const points=[{position:[-14,0,0],normal:[0,1,0],role:'fixation'},{position:[14,0,0],normal:[0,1,0],role:'fixation'}];
  const baseInput={points,width:4,thickness:1.5,hole:2.4,offset:.2,supportHeight:4,washerOuter:5,washerHeight:.6,tolerance:.05,
    surface:{positions:new Float32Array(positions),normals:new Float32Array(normals),triangles:new Float32Array(triangles)}};
  const r0=await generatePlate(baseInput);
  const r1=await generatePlate({...baseInput,localReliefMm:.3});
  const peakMinY=(r)=>{let m=Infinity;for(let i=0;i<r.vertices.length;i+=3)if(Math.abs(r.vertices[i])<.8&&Math.abs(r.vertices[i+2])<.8&&r.vertices[i+1]<1.4)m=Math.min(m,r.vertices[i+1]);return m;};
  const topRange=(r)=>{let mn=Infinity,mx=-Infinity;for(let i=0;i<r.vertices.length;i+=3)if(Math.abs(r.vertices[i])<8&&Math.abs(r.vertices[i+2])<.6&&r.vertices[i+1]>1.3){mn=Math.min(mn,r.vertices[i+1]);mx=Math.max(mx,r.vertices[i+1]);}return mx-mn;};
  assert(topRange(r0)<=.45,`Expected smooth wave-free top across span, got variation ${topRange(r0)}`);
  assert(peakMinY(r1)>peakMinY(r0)+.15,`localReliefMm should carve deeper underside pocket (${peakMinY(r0)} -> ${peakMinY(r1)}) without lifting anchors`);
  assert(Math.abs(r1.audit.boundsMm.max[1]-r0.audit.boundsMm.max[1])<.4,'Screw/bar macro top height should not float away');
});

test('raises the high side on a steep gingival slope and reports any remaining intersection',async()=>{
  // Ridge with diagonal steep molar slope (triangles tilted ~70 deg laterally along z)
  const positions=[],normals=[],triangles=[];
  const xs=[-12,-6,0,6,12],zs=[-3,-1.2,0,1.2,3];
  for(const z of zs)for(const x of xs){
    const y=Math.abs(x)<7&&z>0?z*2.2:0;
    positions.push(x,y,z);normals.push(0,1,0);
  }
  const stride=xs.length;
  for(let zi=0;zi<zs.length-1;zi++)for(let xi=0;xi<xs.length-1;xi++){
    const a=zi*stride+xi,b=a+1,c=(zi+1)*stride+xi,d=c+1;
    const p=idx=>[positions[idx*3],positions[idx*3+1],positions[idx*3+2]];
    triangles.push(...p(a),...p(b),...p(d),...p(a),...p(d),...p(c));
  }
  const points=[{position:[-10,0,0],normal:[0,1,0],role:'fixation'},{position:[10,0,0],normal:[0,1,0],role:'fixation'}];
  const result=await generatePlate({
    points,width:4,thickness:1.5,hole:2.4,offset:.2,supportHeight:4,washerOuter:5,washerHeight:.6,
    surface:{positions:new Float32Array(positions),normals:new Float32Array(normals),triangles:new Float32Array(triangles)},
  });
  let midMinY=Infinity,midMaxY=-Infinity;
  for(let i=0;i<result.vertices.length;i+=3){
    if(Math.abs(result.vertices[i])<=2){
      midMinY=Math.min(midMinY,result.vertices[i+1]);
      midMaxY=Math.max(midMaxY,result.vertices[i+1]);
    }
  }
  // The total Y range must grow with the sloping gum. A fixed world-Y range
  // would force the lateral edge through the scan.
  assert(midMaxY-midMinY>2.1,'the high edge must follow the local gingival height');
  assert(Array.isArray(result.surfaceCrossingPoint),'a remaining local intersection must be reported for review');
  assert(midMinY<=1.0,`Bar floated too high (${midMinY.toFixed(2)} mm) instead of staying close to ridge`);
});
