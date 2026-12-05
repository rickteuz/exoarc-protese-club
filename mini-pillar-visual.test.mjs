import test from 'node:test';
import assert from 'node:assert/strict';
import {MINI_PILLAR_VISUAL,miniPillarVisualProfiles} from './mini-pillar-visual.mjs';

test('default mini pillar preview uses the drawing length and stepped diameters',()=>{
  const visual=miniPillarVisualProfiles();
  assert.equal(visual.overallLengthMm,12.9);
  assert.equal(visual.collarDiameterMm,MINI_PILLAR_VISUAL.collarDiameterMm);
  assert.equal(visual.bodyDiameterMm,MINI_PILLAR_VISUAL.bodyDiameterMm);
  assert.equal(visual.tipDiameterMm,MINI_PILLAR_VISUAL.tipDiameterMm);
  assert.equal(Math.min(...visual.body.map(([,y])=>y)),-9.9);
  assert.equal(Math.max(...visual.crown.map(([,y])=>y)),3);
  assert.equal(visual.headOnly,true);
  assert.deepEqual(visual.head,visual.crown);
});

test('selected height changes the exposed cone while preserving overall visual length',()=>{
  const visual=miniPillarVisualProfiles({height:2,baseDiameter:5,topDiameter:4});
  assert.equal(visual.overallLengthMm,12.9);
  assert.equal(visual.collarDiameterMm,5);
  assert.equal(Math.max(...visual.crown.map(([,y])=>y)),2);
});
