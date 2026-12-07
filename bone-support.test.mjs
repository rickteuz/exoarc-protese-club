import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveBoneSupportDimensions, deriveBoneSupportHeight} from './bone-support.mjs';
import {generatePlate} from './plate-geometry.mjs';
import {computeVertexDistanceMap} from './distance-map.mjs';
import {signedSurfaceClearance} from './surface-clearance.mjs';

test('derives a concentric sleeve from the selected screw diameter', () => {
  const support = deriveBoneSupportDimensions({screwDiameter: 2.4, hole: 3});
  assert.equal(support.innerDiameter, 3);
  assert.equal(support.outerDiameter, 3.9);
  assert(support.outerRadius > support.innerRadius);
});

test('never creates negative support height when the bar is already flush', () => {
  assert.equal(deriveBoneSupportHeight({offsetMm: 0}), 0);
  assert.equal(deriveBoneSupportHeight({offsetMm: .1}), .05);
  assert(Math.abs(deriveBoneSupportHeight({offsetMm: 1, clearanceMm: .1, mergeMm: .05}) - .95) < 1e-12);
});

test('rejects non-positive support dimensions', () => {
  assert.throws(() => deriveBoneSupportDimensions({screwDiameter: 0, hole: 3}));
  assert.throws(() => deriveBoneSupportHeight({offsetMm: -1}));
});

test('adds closed sleeves only in the measured gap above a reference surface', async () => {
  const surface = {
    positions: new Float32Array([-20, 0, -10, 20, 0, -10, -20, 0, 10, 20, 0, 10]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    triangles: new Float32Array([-20, 0, -10, 20, 0, 10, 20, 0, -10, -20, 0, -10, -20, 0, 10, 20, 0, 10])
  };
  const result = await generatePlate({
    points: [-8, 8].map(x => ({position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation', diameter: 2.4})),
    width: 4, thickness: 1.5, hole: 3, offset: 1, supportHeight: 0,
    washerOuter: 5, washerHeight: .8, surface,
    surfaceFit: {enabled: true, source: 'bone STL'},
    boneSupport: {enabled: true, clearanceMm: .1, innerClearanceMm: .15, outerMarginMm: .45, mergeMm: .05}
  });
  assert.equal(result.components, 1);
  assert.equal(result.boneSupportSeats.length, 2);
  assert(result.boneSupportSeats.every(seat => seat.heightMm > .9));
  assert(result.boneSupportSeats.every(seat => Math.abs(seat.outerDiameterMm - 3.9) < 1e-9));
  assert(result.audit.boundsMm.min[1] >= .099);
  assert.equal(result.surfaceCrossingPoint, null);
});

test('uses the bone STL and samples its local topography for each sleeve base', async () => {
  const plane = y => ({
    positions: new Float32Array([-20, y, -10, 20, y, -10, -20, y, 10, 20, y, 10]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    triangles: new Float32Array([-20, y, -10, 20, y, 10, 20, y, -10, -20, y, -10, -20, y, 10, 20, y, 10])
  });
  const result = await generatePlate({
    points: [-8, 8].map(x => ({position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation', diameter: 2.4})),
    width: 4, thickness: 1.5, hole: 3, offset: .2, supportHeight: 0,
    washerOuter: 5, washerHeight: .8, surface: plane(0), boneSurface: plane(-2),
    surfaceFit: {enabled: true, source: 'gingiva STL'},
    boneSupport: {enabled: true, clearanceMm: .1, innerClearanceMm: .15, outerMarginMm: .45, mergeMm: .05}
  });
  assert.equal(result.boneSupportSeats.length, 2);
  assert(result.boneSupportSeats.every(seat => seat.surfaceSource === 'bone STL'));
  assert(result.boneSupportSeats.every(seat => seat.baseFit.includes('bone topography')));
  assert(result.boneSupportSeats.every(seat => seat.heightMm > 2));
  assert.equal(result.gingivaContactExemptions.length, 2);
  assert(result.gingivaContactExemptions.every(region => region.outerRadiusMm > 0 && region.basePosition.length === 3 && region.topPosition.length === 3));
  // The exemption encloses the full local washer/seat footprint; a gum
  // warning must not be reintroduced by the part above the sleeve itself.
  assert(result.gingivaContactExemptions.every(region => region.outerRadiusMm >= 2.5));
  assert(result.gingivaContactExemptions.every(region => region.topPosition[1] > region.basePosition[1]));
});

test('does not report a bone-fitted sleeve as a gingiva clash when the arch is far from the origin', async () => {
  const plane = y => ({
    positions: new Float32Array([30,y,-10,70,y,-10,30,y,10,70,y,10]),
    normals: new Float32Array([0,1,0,0,1,0,0,1,0,0,1,0]),
    triangles: new Float32Array([30,y,-10,70,y,10,70,y,-10,30,y,-10,30,y,10,70,y,10])
  });
  const result = await generatePlate({
    points: [42,58].map(x => ({position:[x,0,0],normal:[0,1,0],role:'fixation',diameter:2.4})),
    width:4, thickness:1.5, hole:3, offset:.2, supportHeight:0,
    washerOuter:5, washerHeight:.8, surface:plane(0), boneSurface:plane(-2),
    surfaceFit:{enabled:true,source:'gingiva STL'},
    boneSupport:{enabled:true,clearanceMm:.1,innerClearanceMm:.15,outerMarginMm:.45,mergeMm:.05}
  });
  assert.equal(result.gingivaContactExemptions.length, 2);
  assert.equal(result.surfaceCrossingPoint, null);
});

test('exempts a sloped bone-fitted sleeve from gingiva contact while respecting the bone surface', async () => {
  const gingiva = {
    positions: new Float32Array([-20, 0, -10, 20, 0, -10, -20, 0, 10, 20, 0, 10]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    triangles: new Float32Array([-20, 0, -10, 20, 0, 10, 20, 0, -10, -20, 0, -10, -20, 0, 10, 20, 0, 10])
  };
  // Sloped cortical bone (~30 deg across Z): y = -2.5 - 0.55 * z
  const yBone = z => -2.5 - 0.55 * z;
  const nLen = Math.hypot(0, 1, 0.55);
  const ny = 1 / nLen, nz = 0.55 / nLen;
  const bone = {
    positions: new Float32Array([
      -20, yBone(-10), -10,  20, yBone(-10), -10,
      -20, yBone(10), 10,    20, yBone(10), 10
    ]),
    normals: new Float32Array([0, ny, nz, 0, ny, nz, 0, ny, nz, 0, ny, nz]),
    triangles: new Float32Array([
      -20, yBone(-10), -10,  20, yBone(10), 10,  20, yBone(-10), -10,
      -20, yBone(-10), -10, -20, yBone(10), 10,  20, yBone(10), 10
    ])
  };
  const result = await generatePlate({
    points: [-8, 8].map(x => ({position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation', diameter: 2.4})),
    width: 4, thickness: 1.5, hole: 3, offset: .2, supportHeight: 0,
    washerOuter: 5, washerHeight: .8, surface: gingiva, boneSurface: bone,
    surfaceFit: {enabled: true, source: 'gingiva STL'},
    boneSupport: {enabled: true, clearanceMm: .1, innerClearanceMm: .15, outerMarginMm: .45, mergeMm: .05}
  });
  assert.equal(result.gingivaContactExemptions.length, 2);
  assert.equal(result.surfaceCrossingPoint, null);
  const gumMap = computeVertexDistanceMap(result.vertices, gingiva, [0, 0, 0], null, null, result.gingivaContactExemptions);
  assert.equal(gumMap.counts.contact, 0);
  const gumClearance = signedSurfaceClearance(result.vertices, gingiva, 400, [0, 0, 0], result.gingivaContactExemptions);
  assert(gumClearance >= -0.05, `Expected no gingiva penetration outside sleeve, got ${gumClearance}`);
  const boneClearance = signedSurfaceClearance(result.vertices, bone, 400, [0, 0, 0]);
  assert(boneClearance >= 0, `Expected sleeve to follow bone without penetrating it, got ${boneClearance}`);
});

test('clamps cliff-edge bone drops without creating thin spikes or sharp edges', async () => {
  const gingiva = {
    positions: new Float32Array([-20, 0, -10, 20, 0, -10, -20, 0, 10, 20, 0, 10]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    triangles: new Float32Array([-20, 0, -10, 20, 0, 10, 20, 0, -10, -20, 0, -10, -20, 0, 10, 20, 0, 10])
  };
  // Cortical ridge at y = -2 for z <= 1.2, dropping abruptly to y = -8 for z > 1.2 (simulating Screw 4 cliff)
  const bone = {
    positions: new Float32Array([
      -20, -2, -10,  20, -2, -10, -20, -2, 1.2,  20, -2, 1.2,
      -20, -8, 1.25, 20, -8, 1.25, -20, -8, 10,  20, -8, 10
    ]),
    normals: new Float32Array([
      0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
      0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0
    ]),
    triangles: new Float32Array([
      -20, -2, -10, 20, -2, 1.2, 20, -2, -10,
      -20, -2, -10, -20, -2, 1.2, 20, -2, 1.2,
      -20, -8, 1.25, 20, -8, 10, 20, -8, 1.25,
      -20, -8, 1.25, -20, -8, 10, 20, -8, 10
    ])
  };
  const result = await generatePlate({
    points: [-8, 8].map(x => ({position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation', diameter: 2.4})),
    width: 4, thickness: 1.5, hole: 3, offset: .2, supportHeight: 0,
    washerOuter: 5, washerHeight: .8, surface: gingiva, boneSurface: bone,
    surfaceFit: {enabled: true, source: 'gingiva STL'},
    boneSupport: {enabled: true, clearanceMm: .1, innerClearanceMm: .15, outerMarginMm: .45, mergeMm: .05}
  });
  assert.equal(result.components, 1);
  assert.equal(result.audit.edgeSafety.status, 'pass');
  assert.equal(result.audit.sharpEdges.count, 0);
  // Must NOT drop down to -8 mm forming cliff spikes; clamped well above -4.0 mm
  assert(result.audit.boundsMm.min[1] > -4.0, `Expected cliff drop to be clamped, got minY=${result.audit.boundsMm.min[1]}`);
  const gumMap = computeVertexDistanceMap(result.vertices, gingiva, [0, 0, 0], null, null, result.gingivaContactExemptions);
  assert.equal(gumMap.counts.contact, 0);
});

test('keeps zero gingiva penetration at offset 0 over an undulating ridge with mini pillars and bone sleeves', async () => {
  const xs = [], zs = [];
  for (let x = -22; x <= 22; x += 1) xs.push(x);
  for (let z = -8; z <= 8; z += 1) zs.push(z);
  const buildSurface = (fn) => {
    const positions = [], normals = [], triangles = [];
    for (const z of zs) for (const x of xs) {
      const y = fn(x, z);
      const dx = (fn(x + 0.05, z) - fn(x - 0.05, z)) / 0.1;
      const dz = (fn(x, z + 0.05) - fn(x, z - 0.05)) / 0.1;
      const len = Math.hypot(-dx, 1, -dz);
      positions.push(x, y, z);
      normals.push(-dx / len, 1 / len, -dz / len);
    }
    const stride = xs.length;
    for (let zi = 0; zi < zs.length - 1; zi++) for (let xi = 0; xi < xs.length - 1; xi++) {
      const a = zi * stride + xi, b = a + 1, c = (zi + 1) * stride + xi, d = c + 1;
      const p = idx => [positions[idx * 3], positions[idx * 3 + 1], positions[idx * 3 + 2]];
      triangles.push(...p(a), ...p(b), ...p(d), ...p(a), ...p(d), ...p(c));
    }
    return { positions: new Float32Array(positions), normals: new Float32Array(normals), triangles: new Float32Array(triangles) };
  };
  // Undulating gingiva ridge with local domes and buccal/lingual roll-off
  const gumFn = (x, z) => 0.45 * Math.sin(x * 0.25) - 0.08 * z * z + 0.25 * Math.cos(z * 0.7);
  const boneFn = (x, z) => gumFn(x, z) - 2.0;
  const gingiva = buildSurface(gumFn);
  const bone = buildSurface(boneFn);
  const pinAt = (x) => ({ position: [x, gumFn(x, 0), 0], normal: [0, 1, 0], role: 'fixation', diameter: 2.4 });
  const result = await generatePlate({
    points: [pinAt(-14), pinAt(0), pinAt(14)],
    miniPillars: [
      { id: 1, position: [-7, gumFn(-7, 0), 0], normal: [0, 1, 0], height: 4, baseDiameter: 4.8, topDiameter: 4.8 },
      { id: 2, position: [7, gumFn(7, 0), 0], normal: [0, 1, 0], height: 4, baseDiameter: 4.8, topDiameter: 4.8 }
    ],
    width: 4, thickness: 1.5, hole: 3, offset: 0, supportHeight: 0,
    washerOuter: 5, washerHeight: .8, surface: gingiva, boneSurface: bone,
    surfaceFit: { enabled: true, source: 'gingiva STL' },
    boneSupport: { enabled: true, clearanceMm: .1, innerClearanceMm: .15, outerMarginMm: .45, mergeMm: .05 }
  });
  assert.equal(result.components, 1);
  assert.equal(result.surfaceCrossingPoint, null, 'Undulating gingiva ridge at offset 0 must not cross the gingiva');
  const gumMap = computeVertexDistanceMap(result.vertices, gingiva, [0, 0, 0], null, null, result.gingivaContactExemptions);
  assert.equal(gumMap.counts.contact, 0, `Expected 0 gingiva contact vertices, got ${gumMap.counts.contact}`);
});

test('keeps zero gingiva penetration for an upright mini pillar on a steep posterior ascending ramp', async () => {
  const xs = [], zs = [];
  for (let x = -18; x <= 18; x += 1) xs.push(x);
  for (let z = -8; z <= 8; z += 1) zs.push(z);
  // Steep posterior ascending ramp (~35 deg for x > 2) simulating MP 4 -> Screw 6
  const gumFn = (x, z) => (x > 2 ? (x - 2) * 0.65 : 0) - 0.04 * z * z;
  const boneFn = (x, z) => gumFn(x, z) - 2.2;
  const build = (fn) => {
    const positions = [], normals = [], triangles = [];
    for (const z of zs) for (const x of xs) {
      const y = fn(x, z);
      const dx = (fn(x + 0.05, z) - fn(x - 0.05, z)) / 0.1;
      const dz = (fn(x, z + 0.05) - fn(x, z - 0.05)) / 0.1;
      const len = Math.hypot(-dx, 1, -dz);
      positions.push(x, y, z);
      normals.push(-dx / len, 1 / len, -dz / len);
    }
    const stride = xs.length;
    for (let zi = 0; zi < zs.length - 1; zi++) for (let xi = 0; xi < xs.length - 1; xi++) {
      const a = zi * stride + xi, b = a + 1, c = (zi + 1) * stride + xi, d = c + 1;
      const p = idx => [positions[idx * 3], positions[idx * 3 + 1], positions[idx * 3 + 2]];
      triangles.push(...p(a), ...p(b), ...p(d), ...p(a), ...p(d), ...p(c));
    }
    return { positions: new Float32Array(positions), normals: new Float32Array(normals), triangles: new Float32Array(triangles) };
  };
  const gingiva = build(gumFn);
  const bone = build(boneFn);
  const result = await generatePlate({
    points: [
      { position: [-10, gumFn(-10, 0), 0], normal: [0, 1, 0], role: 'fixation', diameter: 2.4 },
      { position: [12, gumFn(12, 0), 0], normal: [-0.65 / Math.hypot(0.65, 1), 1 / Math.hypot(0.65, 1), 0], role: 'fixation', diameter: 2.4 }
    ],
    miniPillars: [
      { id: 4, position: [5, gumFn(5, 0), 0], normal: [0, 1, 0], height: 3.35, baseDiameter: 4.8, topDiameter: 4, cupHeightMm: 2.2, cupInnerDiameterMm: 4.9, cupWallThicknessMm: 0.65 }
    ],
    width: 4, thickness: 1.5, hole: 3, offset: 0, supportHeight: 0,
    washerOuter: 5, washerHeight: 0.8, surface: gingiva, boneSurface: bone,
    surfaceFit: { enabled: true, source: 'gingiva STL' },
    boneSupport: { enabled: true, clearanceMm: 0.1, innerClearanceMm: 0.15, outerMarginMm: 0.45, mergeMm: 0.05 }
  });
  assert.equal(result.components, 1);
  assert.equal(result.surfaceCrossingPoint, null, 'Upright mini pillar on steep ramp must not cross gingiva');
  const gumMap = computeVertexDistanceMap(result.vertices, gingiva, [0, 0, 0], null, null, result.gingivaContactExemptions);
  assert.equal(gumMap.counts.contact, 0, `Expected 0 gingiva contact vertices on ramp, got ${gumMap.counts.contact}`);
});
