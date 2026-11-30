import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';

// Translate camera and target together, preserving orientation, zoom and all
// model coordinates. Distance is converted from screen pixels at target depth.
export function panView(camera,target,dx,dy,viewportHeight){
  if(!Number.isFinite(dx)||!Number.isFinite(dy)||!Number.isFinite(viewportHeight)||viewportHeight<=0)return false;
  const depth=camera.position.distanceTo(target);
  const scale=camera.isOrthographicCamera
    ?(camera.top-camera.bottom)/(camera.zoom*viewportHeight)
    :2*depth*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))/(camera.zoom*viewportHeight);
  if(!Number.isFinite(scale))return false;
  const right=new THREE.Vector3(1,0,0).applyQuaternion(camera.quaternion);
  const up=new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion);
  const delta=right.multiplyScalar(-dx*scale).addScaledVector(up,dy*scale);
  camera.position.add(delta);target.add(delta);
  return true;
}

export function installCtrlPan({element,camera,controls,transform,hostWindow=window}){
  let drag=null;
  const finish=()=>{
    if(!drag)return;
    const {id,cursor}=drag;drag=null;
    if(element.hasPointerCapture(id))element.releasePointerCapture(id);
    element.style.cursor=cursor;
  };
  const onDown=e=>{
    if(!e.ctrlKey||e.button!==0||e.pointerType==='touch'||drag||transform.dragging)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,cursor:element.style.cursor};
    element.setPointerCapture(e.pointerId);element.style.cursor='grabbing';
    e.preventDefault();e.stopImmediatePropagation();
  };
  const onMove=e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    drag.x=e.clientX;drag.y=e.clientY;
    panView(camera,controls.target,dx,dy,element.getBoundingClientRect().height);
    e.preventDefault();e.stopImmediatePropagation();
  };
  const onEnd=e=>{
    if(!drag||e.pointerId!==drag.id)return;
    finish();e.preventDefault();e.stopImmediatePropagation();
  };
  element.addEventListener('pointerdown',onDown,true);
  element.addEventListener('pointermove',onMove,true);
  element.addEventListener('pointerup',onEnd,true);
  element.addEventListener('pointercancel',onEnd,true);
  hostWindow.addEventListener('blur',finish);
  return ()=>{
    finish();
    element.removeEventListener('pointerdown',onDown,true);
    element.removeEventListener('pointermove',onMove,true);
    element.removeEventListener('pointerup',onEnd,true);
    element.removeEventListener('pointercancel',onEnd,true);
    hostWindow.removeEventListener('blur',finish);
  };
}
