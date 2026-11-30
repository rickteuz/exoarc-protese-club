import test from 'node:test';
import assert from 'node:assert/strict';
import {voxelPointsToLayerPoints,physicalPointsToLayerPoints,markingSegments} from './dicom-markings.mjs';

test('preserves fractional cut coordinates when moving a mark into the 3D layer',()=>{
  const points=voxelPointsToLayerPoints([[5.25,10.5,15.75]],[10,20,30],[1,2,3]);
  assert.deepEqual(points,[[.25,1,2.25]]);
  assert.deepEqual(physicalPointsToLayerPoints([[5.25,21,47.25]],[10,20,30],[1,2,3]),[[.25,1,2.25]]);
});

test('represents distance and angle marks with their original 3D segments',()=>{
  const points=[[1,2,3],[4,5,6],[7,8,9]];
  assert.deepEqual(markingSegments(points.slice(0,2),'distance'),[[points[0],points[1]]]);
  assert.deepEqual(markingSegments(points,'angle'),[[points[0],points[1]],[points[1],points[2]]]);
  assert.deepEqual(markingSegments(points,'point'),[]);
});
