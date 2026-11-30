import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import { generatePlate } from './plate-geometry.mjs';

function buildGridSurface(minX, maxX, minZ, maxZ, step, heightFn) {
  const tris = [];
  const xs = [];
  const zs = [];
  for (let x = minX; x < maxX - 1e-6; x += step) xs.push(x);
  for (let z = minZ; z < maxZ - 1e-6; z += step) zs.push(z);
  for (const x of xs) {
    for (const z of zs) {
      const y00 = heightFn(x, z);
      const y10 = heightFn(x + step, z);
      const y11 = heightFn(x + step, z + step);
      const y01 = heightFn(x, z + step);
      tris.push(x, y00, z, x + step, y10, z, x + step, y11, z + step);
      tris.push(x, y00, z, x + step, y11, z + step, x, y01, z + step);
    }
  }
  const positions = new Float32Array(tris.length);
  const normals = new Float32Array(tris.length);
  const v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < tris.length; i += 9) {
    v0.set(tris[i], tris[i + 1], tris[i + 2]);
    v1.set(tris[i + 3], tris[i + 4], tris[i + 5]);
    v2.set(tris[i + 6], tris[i + 7], tris[i + 8]);
    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    n.crossVectors(e1, e2).normalize();
    if (n.y < 0) n.negate();
    for (let k = 0; k < 3; k++) {
      positions.set(tris.slice(i + k * 3, i + k * 3 + 3), i + k * 3);
      normals[i + k * 3] = n.x;
      normals[i + k * 3 + 1] = n.y;
      normals[i + k * 3 + 2] = n.z;
    }
  }
  return { positions, normals, triangles: new Float32Array(tris) };
}

test('keeps the bar surface level beside a washer on a flat scan', async () => {
  const surface=buildGridSurface(-15,15,-6,6,.5,()=>0);
  const points=[-10,0,10].map(x=>({position:[x,0,0],normal:[0,1,0],role:'fixation'}));
  const result=await generatePlate({points,surface,width:4,thickness:1.5,hole:2.4,offset:.12,supportHeight:0,washerOuter:5,washerHeight:.8});
  const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(result.vertices,3));
  geometry.setIndex(new THREE.BufferAttribute(result.indices,1));
  const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  const heights=[];
  for(let x=3.2;x<=6.2;x+=.25){
    const hit=new THREE.Raycaster(new THREE.Vector3(x,10,0),new THREE.Vector3(0,-1,0)).intersectObject(mesh)[0];
    assert(hit,`bar must exist at x=${x}`);heights.push(hit.point.y);
  }
  const range=Math.max(...heights)-Math.min(...heights);
  assert(range<.05,`flat scan should not create a hump beside the washer: ${range.toFixed(3)} mm`);
  assert.equal(result.surfaceCrossingPoint,null);
});

test('keeps the bar level beyond the middle washer at a ninety-degree turn', async () => {
  const surface=buildGridSurface(-15,15,-15,15,.5,()=>0);
  const points=[[-10,0,0],[0,0,0],[0,0,10]].map(position=>({position,normal:[0,1,0],role:'fixation'}));
  const result=await generatePlate({points,surface,width:4,thickness:1.5,hole:2.4,offset:.12,supportHeight:0,washerOuter:5,washerHeight:.8});
  const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(result.vertices,3));
  geometry.setIndex(new THREE.BufferAttribute(result.indices,1));
  const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  const heights=[];
  for(const sample of result.curveSamples){
    const [x,,z]=sample.point;
    if(z<3.5||z>7)continue;
    const hit=new THREE.Raycaster(new THREE.Vector3(x,10,z),new THREE.Vector3(0,-1,0)).intersectObject(mesh)[0];
    assert(hit,`bar must exist on its centerline at z=${z}`);heights.push(hit.point.y);
  }
  const range=Math.max(...heights)-Math.min(...heights);
  assert(range<.08,`flat scan must keep the bar centerline level after the middle washer: ${range.toFixed(3)} mm`);
  assert.equal(result.surfaceCrossingPoint,null);
});

test('retains a closed finite structure across turns and local surface bumps', async () => {
  for(const angle of [45,90,135])for(const bump of [0,.35,.7]){
    const surface=buildGridSurface(-15,15,-15,15,.75,(x,z)=>bump*Math.exp(-((x-3)**2+(z-2)**2)/3));
    const a=angle*Math.PI/180;
    const points=[[-9,0,0],[0,0,0],[9*Math.cos(a),0,9*Math.sin(a)]].map(position=>({position,normal:[0,1,0],role:'fixation'}));
    const result=await generatePlate({points,surface,width:4,thickness:1.5,hole:2.4,offset:.12,supportHeight:0,washerOuter:5,washerHeight:.8});
    assert.equal(result.construction.method,'contoured-ribbon',`unexpected fallback: angle ${angle}, bump ${bump}: ${result.construction.reason}`);
    assert.equal(result.audit.closed,true,`closed mesh: angle ${angle}, bump ${bump}`);
    assert.equal(result.components,1,`connected mesh: angle ${angle}, bump ${bump}`);
    assert(result.vertices.every(Number.isFinite),`finite coordinates: angle ${angle}, bump ${bump}`);
  }
});

test('keeps pin seats flush on gum next to adjacent tooth wall and produces identical bulge-free washers', async () => {
  // Scan with a steep +3 mm lateral tooth wall adjacent to Pin 1 (outside washer edge at z > 2.65)
  // plus a rounded +0.75 mm palatal bump under the curved span
  const surface = buildGridSurface(-16, 16, -6, 8, 0.25, (x, z) => {
    const toothWall = (Math.abs(x + 10) < 2.2 && z > 2.65) ? 3.0 : 0;
    const ridgeBump = 0.75 * Math.exp(-((x - 4) * (x - 4) + z * z) / 4.5);
    return toothWall + ridgeBump;
  });

  const points = [
    { position: [-10, 0, 0], normal: [0, 1, 0], role: 'fixation' },
    { position: [0, 0, 0.8], normal: [0, 1, 0], role: 'fixation' },
    { position: [10, 0, 0], normal: [0, 1, 0], role: 'fixation' }
  ];

  const offset = 0.12;
  const thickness = 1.5;
  const washerOuter = 5;
  const washerHeight = 0.8;
  const expectedTopY = offset + thickness + (washerHeight - Math.min(0.6, washerHeight * 0.75));

  const res = await generatePlate({
    points,
    width: 4,
    thickness,
    hole: 2.4,
    offset,
    supportHeight: 4,
    washerOuter,
    washerHeight,
    localReliefMm: 0.4,
    surface
  });

  assert.equal(res.audit.closed, true);
  assert.equal(res.audit.consistentWinding, true);
  assert.equal(res.screwSeats.length, 3);

  // Every pin seat stays flush to its local gum height rather than floating +3 mm due to the adjacent tooth wall
  for (let i = 0; i < res.screwSeats.length; i++) {
    const seat = res.screwSeats[i];
    const center = new THREE.Vector3(...seat.position);
    const axis = new THREE.Vector3(...seat.normal);
    assert(Math.abs(seat.position[1] - expectedTopY) < 0.03,
      `Pin ${i + 1} washer top Y (${seat.position[1].toFixed(3)}) drifted from expected flush top (${expectedTopY.toFixed(3)})`);

    // Zero protuberances above the flat washer collar across the full washer radius
    let maxAboveWasher = -Infinity;
    const collarRadiusSq = (washerOuter / 2 + 0.05) ** 2;
    const pt = new THREE.Vector3();
    for (let vi = 0; vi < res.vertices.length; vi += 3) {
      pt.set(res.vertices[vi], res.vertices[vi + 1], res.vertices[vi + 2]).sub(center);
      const axial = pt.dot(axis);
      const radialSq = pt.lengthSq() - axial * axial;
      if (radialSq <= collarRadiusSq) {
        maxAboveWasher = Math.max(maxAboveWasher, axial);
      }
    }
    assert(maxAboveWasher <= 0.015,
      `Pin ${i + 1} has a bulge rising ${maxAboveWasher.toFixed(3)} mm above the washer face`);
  }

  // Smooth anatomical contour over the +0.75 mm palatal bump without crossing
  assert.equal(res.surfaceCrossingPoint, null, 'Contoured underside should clear the palatal bump without crossing');
});

test('hugs a 75-deg curved ridge arch flush from pin to pin without bowing into midair or pinching washers', async () => {
  // Cylindrical anatomical ridge of radius R = 9 mm in XY plane spanning 0 deg (occlusal) to 75 deg (buccal)
  const R = 9;
  const tris = [];
  const aStep = (85 * Math.PI / 180) / 34;
  const zVals = [-5, -2.5, 0, 2.5, 5];
  for (let ai = 0; ai < 34; ai++) {
    const a0 = -5 * Math.PI / 180 + ai * aStep, a1 = a0 + aStep;
    const x0 = R * Math.sin(a0), y0 = R * Math.cos(a0);
    const x1 = R * Math.sin(a1), y1 = R * Math.cos(a1);
    for (let zi = 0; zi < zVals.length - 1; zi++) {
      const z0 = zVals[zi], z1 = zVals[zi + 1];
      tris.push(x0, y0, z0, x1, y1, z0, x1, y1, z1);
      tris.push(x0, y0, z0, x1, y1, z1, x0, y0, z1);
    }
  }
  const surface = {
    positions: new Float32Array(tris),
    normals: new Float32Array(tris.map((_, i) => (i % 3 === 1 ? 1 : 0))),
    triangles: new Float32Array(tris)
  };
  const a1 = 0, a2 = 75 * Math.PI / 180;
  const points = [
    { position: [R * Math.sin(a1), R * Math.cos(a1), 0], normal: [Math.sin(a1), Math.cos(a1), 0], role: 'fixation' },
    { position: [R * Math.sin(a2), R * Math.cos(a2), 0], normal: [Math.sin(a2), Math.cos(a2), 0], role: 'fixation' }
  ];
  const offset = 0.12, thickness = 1.5, washerOuter = 5, washerHeight = 0.8;
  const res = await generatePlate({
    points, width: 4, thickness, hole: 2.4, offset, supportHeight: 4, washerOuter, washerHeight, surface
  });

  assert.equal(res.audit.closed, true);
  assert.equal(res.components, 1);
  assert.equal(res.surfaceCrossingPoint, null, 'Curved 75-deg ridge arch should have zero STL crossings');

  // Verify every underside vertex across the mid-arch (15..60 deg) hugs the cylinder at ~0.12..0.35 mm (not floating +2..4 mm off gum)
  let minMidClearance = Infinity, maxInnerClearance = 0;
  for (let vi = 0; vi < res.vertices.length; vi += 3) {
    const x = res.vertices[vi], y = res.vertices[vi + 1], z = res.vertices[vi + 2];
    const ang = Math.atan2(x, y);
    if (ang > 0.26 && ang < 1.05 && Math.abs(z) < 0.8) {
      const clearance = Math.hypot(x, y) - R;
      if (clearance < 0.85) {
        minMidClearance = Math.min(minMidClearance, clearance);
        maxInnerClearance = Math.max(maxInnerClearance, clearance);
      }
    }
  }
  assert(minMidClearance >= 0.08 && minMidClearance <= 0.35,
    `Midspan arch should hug ridge flush (0.12..0.35 mm), got min ${minMidClearance.toFixed(3)} mm`);
  assert(maxInnerClearance <= 0.45,
    `Underside must stay flush instead of bowing high into yellow zone, got max ${maxInnerClearance.toFixed(3)} mm`);

  // Verify neither washer has a bulge or pinched step above the expected top
  const expectedTopRadial = R + offset + thickness + (washerHeight - Math.min(0.6, washerHeight * 0.75));
  for (let i = 0; i < res.screwSeats.length; i++) {
    const seatR = Math.hypot(res.screwSeats[i].position[0], res.screwSeats[i].position[1]);
    assert(Math.abs(seatR - expectedTopRadial) < 0.04,
      `Pin ${i + 1} drifted from flush arch radius (${seatR.toFixed(3)} vs ${expectedTopRadial.toFixed(3)})`);
  }
});
