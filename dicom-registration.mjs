import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';

export function fitDistanceForBox(size,fov,aspect,padding=1.1){
  const halfVertical=THREE.MathUtils.degToRad(fov/2),halfHorizontal=Math.atan(Math.tan(halfVertical)*Math.max(.01,aspect));
  return Math.max(1,size.length()/2)/Math.sin(Math.min(halfVertical,halfHorizontal))*padding;
}
export function dicomViewDirections(layer){
  layer.updateWorldMatrix(true,false);
  const axes=layer.userData.directions||[[1,0,0],[0,1,0],[0,0,1]];
  const native=new THREE.Matrix4().makeBasis(...axes.map(axis=>new THREE.Vector3(...axis)));
  const pose=new THREE.Matrix4().extractRotation(layer.matrixWorld).multiply(native.invert());
  return {front:new THREE.Vector3(0,-1,0).transformDirection(pose),top:new THREE.Vector3(0,0,1).transformDirection(pose),side:new THREE.Vector3(1,0,0).transformDirection(pose)};
}

export function findDicomSurface(root){
  let found=null;
  root?.traverseVisible(node=>{if(!found&&node.userData?.dicomSurface)found=node;});
  return found;
}
export function rigidMatrix(elements){
  if(!Array.isArray(elements)||elements.length!==16||!elements.every(Number.isFinite))throw Error('Transformação incompleta ou não finita.');
  const matrix=new THREE.Matrix4().fromArray(elements),basis=[0,1,2].map(i=>new THREE.Vector3().setFromMatrixColumn(matrix,i));
  if(Math.abs(matrix.determinant()-1)>1e-5||basis.some(v=>Math.abs(v.length()-1)>1e-5)||Math.abs(basis[0].dot(basis[1]))>1e-5||Math.abs(basis[0].dot(basis[2]))>1e-5||Math.abs(basis[1].dot(basis[2]))>1e-5||[3,7,11].some(i=>Math.abs(elements[i])>1e-8)||Math.abs(elements[15]-1)>1e-8)throw Error('O registro deve preservar escala e orientação, sem reflexão.');
  return matrix;
}
export function setObjectWorldMatrix(object,elements){
  const world=rigidMatrix(elements);object.parent?.updateWorldMatrix(true,false);
  const local=object.parent?object.parent.matrixWorld.clone().invert().multiply(world):world;
  local.decompose(object.position,object.quaternion,object.scale);object.updateMatrix();object.updateWorldMatrix(false,true);
}
export function relativePoses(volume,layers){
  volume.updateWorldMatrix(true,false);const inverse=volume.matrixWorld.clone().invert();
  return layers.map(({id,object})=>{object.updateWorldMatrix(true,false);return {id,matrix:inverse.clone().multiply(object.matrixWorld).toArray()};});
}
export function relativePosesMatch(a,b,tolerance=1e-6){
  return Array.isArray(a)&&a.length===b.length&&a.every(entry=>{const other=b.find(item=>item.id===entry.id);return other&&Array.isArray(entry.matrix)&&entry.matrix.length===16&&entry.matrix.every((n,i)=>Number.isFinite(n)&&Math.abs(n-other.matrix[i])<=tolerance);});
}
export function spatialRecordMatches(record,seriesInstanceUid,files){
  return record?.version===1&&Boolean(seriesInstanceUid)&&record.seriesInstanceUid===seriesInstanceUid&&Array.isArray(record.files)&&record.files.length===files.length&&record.files.every((file,i)=>file.name===files[i]?.name&&file.size===files[i]?.size&&/^[a-f0-9]{64}$/i.test(file.sha256||'')&&file.sha256===files[i]?.sha256);
}
