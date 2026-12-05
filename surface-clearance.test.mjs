import assert from 'node:assert/strict';
import {signedSurfaceClearance,alignSurfaceNormalsToPins} from './surface-clearance.mjs';

const surface={positions:new Float32Array([-1,0,0,1,0,0]),normals:new Float32Array([0,1,0,0,1,0])};
assert.ok(Math.abs(signedSurfaceClearance(new Float32Array([-0.5,.25,0,.5,.4,0]),surface)-.25)<1e-6);
assert.ok(Math.abs(signedSurfaceClearance(new Float32Array([0,-.2,0]),surface)+.2)<1e-6);
assert.ok(Math.abs(signedSurfaceClearance(new Float32Array([0,-.03,0]),surface)-.03)<1e-6);
assert.equal(signedSurfaceClearance(new Float32Array([0,0,0]),null),Infinity);

// Inverted open-shell STL normals must orient toward placed pin normals
const inverted={positions:new Float32Array([-5,0,0,5,0,0]),normals:new Float32Array([0,-1,0,0,-1,0]),count:2};
const aligned=alignSurfaceNormalsToPins(inverted,[{position:[-5,0,0],normal:[0,1,0]},{position:[5,0,0],normal:[0,1,0]}]);
assert.ok(signedSurfaceClearance(new Float32Array([-5,.3,0,5,.4,0]),aligned)>=.299);

// Moving a sleeve does not turn off the independent bone collision check.
const movedSleeve=new Float32Array([0,-1.95,0]);
const sleeveRegion=[{basePosition:[0,-2,0],topPosition:[0,0,0],outerRadiusMm:1}];
const translated=[30,0,0];
const gum={positions:new Float32Array([30,0,0]),normals:new Float32Array([0,1,0])};
const bone={positions:new Float32Array([30,-1.8,0]),normals:new Float32Array([0,1,0])};
assert.equal(signedSurfaceClearance(movedSleeve,gum,400,translated,sleeveRegion),Infinity);
assert.ok(signedSurfaceClearance(movedSleeve,bone,400,translated)<-.05);
