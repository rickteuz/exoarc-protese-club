import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import {findDicomSurface,setObjectWorldMatrix,relativePoses,relativePosesMatch,spatialRecordMatches,fitDistanceForBox,dicomViewDirections} from './dicom-registration.mjs';

test('camera fits all box corners in both narrow and wide viewports',()=>{
  const size=new THREE.Vector3(172,172,177),radius=size.length()/2;
  for(const aspect of [.3,1.2,2]){
    const distance=fitDistanceForBox(size,35,aspect),halfVertical=THREE.MathUtils.degToRad(35/2),halfHorizontal=Math.atan(Math.tan(halfVertical)*aspect);
    assert(distance*Math.sin(halfVertical)>radius);assert(distance*Math.sin(halfHorizontal)>radius);
  }
});
test('DICOM front/top follow patient axes even for oblique acquisition and shared rotations',()=>{
  const layer=new THREE.Group(),native=new THREE.Matrix4().makeRotationX(.7),pose=new THREE.Matrix4().makeRotationZ(-.4);
  layer.userData.directions=[0,1,2].map(i=>new THREE.Vector3().setFromMatrixColumn(native,i).toArray());
  layer.quaternion.setFromRotationMatrix(pose.clone().multiply(native));
  const axes=dicomViewDirections(layer);
  assert(axes.front.distanceTo(new THREE.Vector3(0,-1,0).transformDirection(pose))<1e-10);
  assert(axes.top.distanceTo(new THREE.Vector3(0,0,1).transformDirection(pose))<1e-10);
});

test('finds an actual visible DICOM surface using userdata rather than a dotted property name',()=>{
  const root=new THREE.Group(),nested=new THREE.Group(),mesh=new THREE.Mesh();mesh.userData.dicomSurface=true;root.add(nested);nested.add(mesh);
  assert.equal(findDicomSurface(root),mesh);mesh.visible=false;assert.equal(findDicomSurface(root),null);
});
test('one rigid registration moves both arches together and preserves their occlusion',()=>{
  const scene=new THREE.Scene(),anatomy=new THREE.Group(),root=new THREE.Group();scene.add(anatomy);anatomy.rotation.z=.3;anatomy.add(root);
  const upper=new THREE.Object3D(),lower=new THREE.Object3D();upper.position.set(5,2,10);lower.position.set(-2,4,-8);root.add(upper,lower);scene.updateMatrixWorld(true);
  const before=upper.getWorldPosition(new THREE.Vector3()).distanceTo(lower.getWorldPosition(new THREE.Vector3()));
  const aligned=new THREE.Matrix4().makeRotationX(.6).setPosition(30,-80,12);
  setObjectWorldMatrix(root,aligned.toArray());scene.updateMatrixWorld(true);
  assert(Math.abs(upper.getWorldPosition(new THREE.Vector3()).distanceTo(lower.getWorldPosition(new THREE.Vector3()))-before)<1e-10);
  root.matrixWorld.elements.forEach((n,i)=>assert(Math.abs(n-aligned.elements[i])<1e-10));
});
test('a shared movement preserves validation while an independent movement invalidates it',()=>{
  const scene=new THREE.Scene(),volume=new THREE.Group(),stl=new THREE.Object3D();scene.add(volume,stl);stl.position.set(7,8,9);
  const layers=[{id:'arch',object:stl}],before=relativePoses(volume,layers);
  scene.rotation.set(.3,-.2,.9);scene.position.set(9,14,-70);scene.updateMatrixWorld(true);
  assert(relativePosesMatch(before,relativePoses(volume,layers)));
  stl.position.x+=.1;assert(!relativePosesMatch(before,relativePoses(volume,layers)));
});
test('saved poses cannot be reused against a different DICOM series or STL file',()=>{
  const file={name:'upper.stl',size:12,sha256:'a'.repeat(64)};
  const record={version:1,seriesInstanceUid:'series-1',files:[file]};
  assert(spatialRecordMatches(record,'series-1',[file]));
  assert(!spatialRecordMatches(record,'series-2',[file]));
  assert(!spatialRecordMatches(record,'series-1',[{...file,size:13}]));
  assert(!spatialRecordMatches(record,'series-1',[{...file,sha256:'b'.repeat(64)}]));
  assert(!spatialRecordMatches({...record,files:[{name:file.name,size:file.size}]},'series-1',[file]));
  assert(!spatialRecordMatches({...record,seriesInstanceUid:''},'',[file]));
});
test('restoration rejects reflection, scale, singular and nonfinite transforms',()=>{
  const object=new THREE.Group();
  for(const scale of [0,-1,2])assert.throws(()=>setObjectWorldMatrix(object,new THREE.Matrix4().makeScale(scale,1,1).toArray()));
  const matrix=new THREE.Matrix4().toArray();matrix[12]=NaN;assert.throws(()=>setObjectWorldMatrix(object,matrix));
});
