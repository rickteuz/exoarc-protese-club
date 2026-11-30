import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import {panView,installCtrlPan} from './viewport-navigation.mjs';

test('pans camera and target together without rotating or changing distance',()=>{
  const camera=new THREE.PerspectiveCamera(35,1,.1,4000),target=new THREE.Vector3(4,5,6);
  camera.position.set(40,30,80);camera.lookAt(target);camera.updateMatrixWorld();
  const beforeCamera=camera.position.clone(),beforeTarget=target.clone(),beforeRotation=camera.quaternion.clone(),distance=camera.position.distanceTo(target);
  assert(panView(camera,target,80,-40,800));
  assert(camera.position.clone().sub(beforeCamera).distanceTo(target.clone().sub(beforeTarget))<1e-10);
  assert(camera.quaternion.angleTo(beforeRotation)<1e-7);
  assert(Math.abs(camera.position.distanceTo(target)-distance)<1e-10);
});

test('ctrl drag intercepts selection and moves only the view until release',()=>{
  const listeners=new Map(),capture=new Set(),style={cursor:''};
  const element={style,addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener(){},
    setPointerCapture:id=>capture.add(id),hasPointerCapture:id=>capture.has(id),releasePointerCapture:id=>capture.delete(id),
    getBoundingClientRect:()=>({height:600})};
  const hostWindow={addEventListener(){},removeEventListener(){}};
  const camera=new THREE.PerspectiveCamera(35,1,.1,100);camera.position.set(0,0,30);camera.lookAt(0,0,0);
  const controls={target:new THREE.Vector3()},transform={dragging:false};
  installCtrlPan({element,camera,controls,transform,hostWindow});
  const event=(x,y,ctrl=true)=>({ctrlKey:ctrl,button:0,pointerType:'mouse',pointerId:1,clientX:x,clientY:y,
    preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}});
  const plain=event(10,10,false);listeners.get('pointerdown')(plain);assert(!plain.stopped);
  const down=event(10,10);listeners.get('pointerdown')(down);assert(down.stopped);assert(capture.has(1));
  const moved=event(50,30,false);listeners.get('pointermove')(moved);assert(moved.stopped);assert(controls.target.length()>0);
  const up=event(50,30,false);listeners.get('pointerup')(up);assert(up.stopped);assert(!capture.has(1));assert.equal(style.cursor,'');
});
