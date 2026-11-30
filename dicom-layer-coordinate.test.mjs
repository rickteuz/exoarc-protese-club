import test from 'node:test';
import assert from 'node:assert/strict';
import {voxelToDicomLayerPosition,dicomLayerPositionToVoxel} from './dicom-layer-coordinate.mjs';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';

test('scene point round-trips into voxels after independent volume rotation and translation',()=>{
  const group=new THREE.Group();group.rotation.set(.4,-.8,1.1);group.position.set(60,-25,100);group.updateMatrixWorld(true);
  const voxel=[11.25,35.5,22.75],dimensions=[100,90,80],spacing=[.2,.3,.4];
  const local=new THREE.Vector3(...voxelToDicomLayerPosition(voxel,dimensions,spacing));
  const world=group.localToWorld(local.clone());
  const restored=dicomLayerPositionToVoxel(group.worldToLocal(world).toArray(),dimensions,spacing);
  restored.forEach((n,i)=>assert(Math.abs(n-voxel[i])<1e-10));
});

test('usa o mesmo referencial físico do volume 3D, sem deslocamento de meio voxel',()=>{
  assert.deepEqual(voxelToDicomLayerPosition([0,0,0],[10,20,30],[1,2,3]),[-5,-20,-45]);
  assert.deepEqual(voxelToDicomLayerPosition([5,10,15],[10,20,30],[1,2,3]),[0,0,0]);
});

test('rejeita coordenadas DICOM incompletas ou não finitas',()=>{
  assert.throws(()=>voxelToDicomLayerPosition([1,2],[10,20,30],[1,2,3]),/incompletas/);
  assert.throws(()=>voxelToDicomLayerPosition([1,2,Number.NaN],[10,20,30],[1,2,3]),/inválidas/);
});

test('preserva a posição fracionária marcada no corte ao projetar para o palco 3D',()=>{
  assert.deepEqual(voxelToDicomLayerPosition([5.25,10.5,15.75],[10,20,30],[1,2,3]),[.25,1,2.25]);
});
