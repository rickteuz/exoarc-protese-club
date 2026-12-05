import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleLinear,makeFrame,arcAt,patientPoint,renderFrame,makeSegmentFrame} from './dicom-reslice.mjs';
const volume={dimensions:[3,3,3],spacing:[2,3,4],pixels:Float32Array.from({length:27},(_,i)=>i),slope:[1,1,1],intercept:[0,0,0],origin:[10,20,30],directions:[[0,1,0],[-1,0,0],[0,0,1]]};
test('interpolates anisotropic voxels without sampling outside the scan',()=>{
  assert.equal(sampleLinear(volume,[2,3,4]),13);
  assert.equal(sampleLinear(volume,[1,1.5,2]),6.5);
  assert.equal(sampleLinear(volume,[-1,0,0]),null);
});
test('maps acquisition coordinates into patient coordinates with direction cosines',()=>assert.deepEqual(patientPoint(volume,[2,3,4]),[7,22,34]));
test('orthogonal frames preserve physical extents and center',()=>{
  for(const kind of ['axial','coronal','sagittal'])assert.deepEqual(makeFrame(volume,kind,.5).map(.5,.5),[2,3,4]);
  assert.deepEqual(makeFrame(volume,'axial',.5).map(0,0),[0,6,4]);
});
test('panoramic position follows physical arc length and transverse is perpendicular',()=>{
  const curve=[[0,0,0],[4,0,0],[4,6,0]];
  assert.deepEqual(arcAt(curve,.7).point,[4,3,0]);
  const panorama=makeFrame(volume,'panoramic',.5,curve);
  assert.equal(panorama.width,10);assert.deepEqual(panorama.map(.7,.5),[4,3,4]);
  assert.deepEqual(makeFrame(volume,'transverse',.7,curve).map(.5,.5),[4,3,4]);
});
test('requires explicit valid anatomical references for suture',()=>{
  assert.throws(()=>makeFrame(volume,'suture',.5),/ENA/);
  assert.throws(()=>makeFrame(volume,'suture',.5,[],[[0,0,0],[2,3,4]]),/mesmo corte/);
  assert.deepEqual(makeFrame(volume,'suture',.5,[],[[2,0,0],[2,6,8]]).map(.5,.5),[2,3,4]);
});
test('projection and slice produce bounded RGBA buffers',()=>{
  for(const kind of ['axial','telerx']){
    const frame=makeFrame(volume,kind,.5),image=renderFrame(volume,frame,12,30,15);
    assert.equal(image.data.length,image.width*image.height*4);
    assert.equal(image.data[3],255);
  }
});
test('TeleRX keeps acquisition depth as a real 3D ray instead of inventing a point',()=>{
  const frame=makeFrame(volume,'telerx',.5),ray=frame.projectionRay(.25,.75);
  assert.equal(frame.projection,true);
  assert.deepEqual(ray[0],[0,frame.map(.25,.75)[1],frame.map(.25,.75)[2]]);
  assert.deepEqual(ray[1],[frame.depth,frame.map(.25,.75)[1],frame.map(.25,.75)[2]]);
  assert.notDeepEqual(ray[0],ray[1]);
});


test('corte obliquo preserva os dois pontos em coordenadas fisicas e rejeita pontos fora do volume',()=>{
  const a=[2,4,6], b=[4,6,9], v={dimensions:[10,10,10],spacing:[1,2,3]};
  const f=makeSegmentFrame(v,a,b);
  assert.ok(f);
  for(const [i,x] of f.endpointFractions.entries()) assert.ok(f.map(x,.5).every((n,j)=>Math.abs(n-[a,b][i][j])<1e-9));
  assert.equal(makeSegmentFrame(v,a,[-1,6,9]),null);
  assert.equal(makeSegmentFrame(v,a,a),null);
});
