import test from 'node:test';
import assert from 'node:assert/strict';
import {interleaveMiniPillars} from './mini-pillar-route.mjs';

test('mini pillars become route anchors without changing screw order', () => {
  const screws = [0, 10, 20].map(x => ({position: [x, 0, 0], normal: [0, 1, 0], role: 'fixation'}));
  const a = {id: 1, position: [6, 0, 7], normal: [0, 1, 0]};
  const b = {id: 2, position: [14, 0, -6], normal: [0, 1, 0]};
  const original = JSON.stringify(screws);
  const result = interleaveMiniPillars(screws, [b, a]);
  assert.deepEqual(result.points.map(point => point.id ?? null), [null, 1, null, 2, null]);
  assert.deepEqual(result.spanSources, [0, 0, 1, 1]);
  assert.deepEqual(result.points[1].position, a.position);
  assert.equal(JSON.stringify(screws), original);
});
test('mini pillars beyond either end extend the route rather than folding it back', () => {
  const screws=[0,10].map(x=>({position:[x,0,0],normal:[0,1,0],role:'fixation'}));
  const before={id:1,position:[-5,0,1],normal:[0,1,0]};
  const after={id:2,position:[16,0,2],normal:[0,1,0]};
  const result=interleaveMiniPillars(screws,[after,before]);
  assert.deepEqual(result.points.map(point=>point.id??null),[1,null,null,2]);
  assert.deepEqual(result.spanSources,[0,0,0]);
});
