import test from 'node:test';
import assert from 'node:assert/strict';
import {isBoneThicknessSegment, measureGingivaPoint, measureGingivaThickness, thicknessAvailabilityReason,pickGingivaBoundary} from './gingiva-thickness.mjs';

test('mede a distância entre a superfície externa e o limite interno segmentado', () => {
  const result = measureGingivaThickness({
    outerPositions: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]),
    outerNormals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
    innerPositions: new Float32Array([0, 2, 0, 1, 2, 0, 2, 2, 0]),
    maxThicknessMm: 5,
    cellSizeMm: 1
  });
  assert.equal(result.status, 'measured');
  assert.equal(result.measuredSamples, 3);
  assert.equal(result.meanMm, 2);
  assert.equal(result.medianMm, 2);
});

test('mede a distância usando um STL ósseo como superfície interna', () => {
  const result = measureGingivaThickness({
    outerPositions: [0, 0, 0, 1, 0, 0],
    outerNormals: [0, 1, 0, 0, 1, 0],
    innerPositions: [0, 1.5, 0, 1, 1.5, 0],
    innerSource: 'STL ósseo',
    maxThicknessMm: 5,
    cellSizeMm: 1,
    returnSamples: true
  });
  assert.equal(result.status, 'measured');
  assert.equal(result.method, 'nearest STL ósseo boundary point');
  assert.equal(result.meanMm, 1.5);
  assert.equal(result.samples.length, 2);
  assert.equal(result.samples[0].thicknessMm, 1.5);
});

test('mede um ponto local para a ficha do parafuso ou mini pilar', () => {
  const result = measureGingivaPoint({
    outerPosition: [0, 0, 0],
    outerNormal: [0, 1, 0],
    innerPositions: [0, 2, 0, 5, 0, 0],
    maxThicknessMm: 5
  });
  assert.equal(result.status, 'measured');
  assert.equal(result.thicknessMm, 2);
  assert.deepEqual(result.innerPosition, [0, 2, 0]);
});

test('não inventa medição sem as duas superfícies', () => {
  const result = measureGingivaThickness({outerPositions: [0, 0, 0], innerPositions: []});
  assert.equal(result.status, 'unavailable');
  assert.equal(result.measuredSamples, 0);
});

test('classifica somente rótulos ósseos para o limite interno', () => {
  assert.equal(isBoneThicknessSegment('Mandible bone'), true);
  assert.equal(isBoneThicknessSegment('Osso alveolar'), true);
  assert.equal(isBoneThicknessSegment('Nervo alveolar inferior'), false);
});

test('explica por que um STL isolado não fornece espessura', () => {
  assert.match(thicknessAvailabilityReason({hasOuter: true}), /STL isolado/);
  assert.match(thicknessAvailabilityReason({hasOuter: true, hasDicom: true}), /alinhamento/);
  assert.equal(thicknessAvailabilityReason({hasOuter: true, hasReferences: true, registrationConfirmed: true}), null);
  assert.match(thicknessAvailabilityReason({hasOuter: true, hasReferences: true, innerSource: 'STL ósseo'}), /mesma escala/);
});


test('mapa e cursor ignoram o vizinho lateral e usam o mesmo limite interno', () => {
  const outerPosition=[0,0,0], outerNormal=[0,0,1], innerPositions=[1,0,0, 0,0,2];
  const point=measureGingivaPoint({outerPosition,outerNormal,innerPositions});
  const map=measureGingivaThickness({outerPositions:outerPosition,outerNormals:outerNormal,innerPositions,returnSamples:true});
  assert.equal(point.thicknessMm,2);
  assert.equal(map.samples[0].thicknessMm,point.thicknessMm);
  assert.deepEqual(map.samples[0].innerPosition,point.innerPosition);
});


test('usa apenas um segmento confirmado da arcada correta',()=>{
  const r=(label,source='DICOM SEG')=>({label,source,registrationConfirmed:true,positions:[0,0,2]});
  const mandible=r('Mandíbula');
  assert.equal(pickGingivaBoundary([r('Maxila'),mandible], 'lower'),mandible);
  assert.equal(pickGingivaBoundary([mandible,r('Mandible 2')], 'lower'),null);
  assert.equal(pickGingivaBoundary([r('Mandíbula','DICOM derivado por limiar')], 'lower'),null);
  assert.equal(pickGingivaBoundary([{...mandible,registrationConfirmed:false}], 'lower'),null);
  assert.equal(pickGingivaBoundary([r('Maxila e mandíbula')], 'lower'),null);
});


test('empate entre limites internos não depende da ordem nem muda entre mapa e cursor',()=>{
  const outerPosition=[0,0,0],outerNormal=[0,0,1];
  for(const innerPositions of [[1,0,2,-1,0,2],[-1,0,2,1,0,2]]){
    const point=measureGingivaPoint({outerPosition,outerNormal,innerPositions});
    const map=measureGingivaThickness({outerPositions:outerPosition,outerNormals:outerNormal,innerPositions,returnSamples:true});
    assert.deepEqual(point.innerPosition,[-1,0,2]);
    assert.deepEqual(map.samples[0].innerPosition,point.innerPosition);
  }
});
