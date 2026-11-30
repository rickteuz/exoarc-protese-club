import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDicomSeg,rasterizeDicomSeg,isNerveSegment} from './dicom-seg.mjs';

const item=(values={},sequences={})=>({
  string(tag){return values[tag]??null;},
  uint16(tag){const value=values[tag];return Number.isFinite(value)?value:undefined;},
  elements:Object.fromEntries(Object.entries(sequences).map(([tag,items])=>[tag,{items:items.map(value=>({dataSet:value}))}]))
});

test('reads a packed DICOM SEG mask and preserves segment metadata',()=>{
  const segment=item({'x00620004':'1','x00620005':'Mandibular canal','x00620008':'AUTOMATIC'});
  const frame0=item({'x00200032':'0\\0\\0'}, {'x0062000a':[item({'x0062000b':'1'})], 'x00209113':[item({'x00200032':'0\\0\\0'})], 'x00209116':[item({'x00200037':'1\\0\\0\\0\\1\\0'})], 'x00209111':[item({'x00280030':'1\\1'})]});
  const frame1=item({'x00200032':'0\\0\\1'}, {'x0062000a':[item({'x0062000b':'1'})], 'x00209113':[item({'x00200032':'0\\0\\1'})], 'x00209116':[item({'x00200037':'1\\0\\0\\0\\1\\0'})], 'x00209111':[item({'x00280030':'1\\1'})]});
  const bytes=new Uint8Array(12);bytes.set([1,0,0,0,0,0,0,0,0,0,0,0],0);
  const ds=item({'x0020000e':'SEG1','x00081115':null,'x00200052':'FRAME1','x00280010':3,'x00280011':4,'x00280008':'2','x00280100':1,'x00280002':1}, {
    'x00620002':[segment], 'x52009230':[frame0,frame1]
  });
  ds.elements.x7fe00010={dataOffset:0,length:bytes.length};
  const seg=parseDicomSeg(ds,bytes);
  assert.equal(seg.segments[0].label,'Mandibular canal');
  assert.equal(seg.frameRecords.length,2);
  const mapped=rasterizeDicomSeg(seg,{dimensions:[4,3,2],spacing:[1,1,1],origin:[0,0,0],directions:[[1,0,0],[0,1,0],[0,0,1]]});
  assert.equal(mapped.length,1);
  assert.equal(mapped[0].mask[0],1);
  assert.equal(isNerveSegment(mapped[0].label),true);
});

test('does not classify unrelated segment names as nerves',()=>{
  assert.equal(isNerveSegment('Mandible bone'),false);
  assert.equal(isNerveSegment('Inferior alveolar canal'),true);
});
