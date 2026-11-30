import test from 'node:test';
import assert from 'node:assert/strict';
import {previewGrid, marchingGridTransform, applyLayerOpacity, acquisitionSummary} from './dicom-display-model.mjs';

test('preview preserves physical voxel-center extents for anisotropic downsampling',()=>{
  const grid=previewGrid([512,400,354],[.3,.4,.5],256);
  assert.deepEqual(grid.shape,[256,200,177]);
  for(let i=0;i<3;i++){
    assert.equal(grid.start[i],-[512,400,354][i]*[.3,.4,.5][i]/2);
    assert(Math.abs((grid.shape[i]-1)*grid.step[i]-([512,400,354][i]-1)*[.3,.4,.5][i])<1e-10);
  }
});
test('MarchingCubes lattice maps first and last samples to the source coordinates',()=>{
  const start=[-10,-20,-30],extent=[19,38,57],resolution=64;
  const transform=marchingGridTransform(start,extent,resolution);
  for(let i=0;i<3;i++){
    assert(Math.abs(-transform.scale[i]+transform.position[i]-start[i])<1e-10);
    assert(Math.abs(((resolution-1)/resolution*2-1)*transform.scale[i]+transform.position[i]-(start[i]+extent[i]))<1e-10);
  }
});
test('independent opacity is absolute and restores depth flags and shader alpha',()=>{
  const material={uniforms:{u_opacity:{value:1}}};
  applyLayerOpacity(material,.5,.4);assert.equal(material.opacity,.2);assert.equal(material.uniforms.u_opacity.value,.2);assert.equal(material.depthWrite,false);
  applyLayerOpacity(material,1,1);assert.equal(material.opacity,1);assert.equal(material.depthWrite,true);
  assert.throws(()=>applyLayerOpacity(material,NaN,1));
});
test('metadata does not invent anatomical layers or assume HU when units are absent',()=>{
  const summary=acquisitionSummary({dimensions:[2,2,3],spacing:[1,1,2]},'exam.zip');
  assert.equal(summary.units,'Unidade de intensidade não informada');
  assert.equal(summary.archive,'exam.zip');
  assert.equal(summary.series,'Não informada');
});
