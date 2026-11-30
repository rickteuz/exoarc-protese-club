import test from 'node:test';
import assert from 'node:assert/strict';
import {orderDicomSeries,decodeDicomVolume,sampleDicom} from './dicom-volume.mjs';

function slice(z,number){
  return {width:2,height:2,spacing:[.3,.2],position:[0,0,z],orientation:[1,0,0,0,1,0],
    bits:16,stored:12,high:11,signed:true,slope:2,intercept:-1000,syntax:'1.2.840.10008.1.2.1',
    data:new Uint8Array([number&255,(number>>>8)&255,0,0,0,0,0,0])};
}
test('keeps physical spacing and signed pixels when the archive order is reversed',()=>{
  const volume=decodeDicomVolume(orderDicomSeries([slice(1,2),slice(.5,4095),slice(0,5)]));
  assert.deepEqual(volume.dimensions,[2,2,3]);
  assert.deepEqual(volume.spacing,[.2,.3,.5]);
  assert.equal(sampleDicom(volume,0,0,0),-990);
  assert.equal(sampleDicom(volume,0,0,1),-1002);
  assert.equal(sampleDicom(volume,0,0,2),-996);
});
test('rejects missing or duplicate cuts instead of displaying a distorted volume',()=>{
  assert.throws(()=>orderDicomSeries([slice(0,0),slice(1,0),slice(3,0)]),/irregular/);
  assert.throws(()=>orderDicomSeries([slice(0,0),slice(0,0),slice(1,0)]),/duplicados/);
});
