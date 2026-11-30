import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

test('derived surface retains a known source plane and never mutates acquired pixels',async()=>{
  const local=path=>fileURLToPath(new URL(path,import.meta.url));
  const result=await build({entryPoints:[local('./dicom-render.mjs')],bundle:true,write:false,platform:'node',format:'esm',alias:{
    'three':local('./geometry-deps/node_modules/three/build/three.module.js'),
    'three/addons/shaders/VolumeShader.js':local('./geometry-deps/node_modules/three/examples/jsm/shaders/VolumeShader.js'),
    'three/addons/objects/MarchingCubes.js':local('./geometry-deps/node_modules/three/examples/jsm/objects/MarchingCubes.js'),
  }});
  const {createVolumeLayer}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
  // Synthetic calibration fixture only: an intensity step at voxel X=149.5.
  const dimensions=[300,12,12],pixels=Uint16Array.from({length:300*12*12},(_,i)=>i%300<150?0:1000);
  const before=pixels.slice(),slope=new Float32Array(12).fill(1),intercept=new Float32Array(12);
  const layer=createVolumeLayer({dimensions,spacing:[1,2,3],directions:[[1,0,0],[0,1,0],[0,0,1]],pixels,slope,intercept});
  try{
    layer.update(500,'surface');layer.setDisplay({primaryOpacity:.35});
    const surface=layer.mesh.children.find(child=>child.userData.dicomSurface);
    assert(surface.count>0);
    const positions=surface.geometry.attributes.position;
    for(let i=0;i<surface.count;i++)assert(Math.abs(positions.getX(i)*surface.scale.x+surface.position.x+.5)<2.5);
    layer.update(500,'mip');layer.setDisplay({primaryOpacity:.35});
    const mip=layer.mesh.children.find(child=>child.material?.uniforms?.u_data);
    assert.equal(surface.visible,false);assert.equal(mip.visible,true);
    assert.equal(mip.material.uniforms.u_opacity.value,.35);
    assert.match(mip.material.fragmentShader,/gl_FragColor\.a \*= u_opacity/);
    layer.setDisplay({primaryVisible:false,secondaryVisible:true,secondaryThreshold:200,secondaryOpacity:.4});
    const secondary=layer.mesh.children.find(child=>child.userData.dicomSoftTissue);
    assert.equal(mip.visible,false);assert.equal(secondary.visible,true);assert.equal(secondary.material.opacity,.4);
    layer.setDisplay({primaryVisible:true,primaryOpacity:1,secondaryVisible:false});
    assert.equal(secondary.visible,false);assert.equal(mip.material.uniforms.u_opacity.value,1);
    assert.deepEqual(pixels,before);assert.deepEqual(slope,new Float32Array(12).fill(1));assert.deepEqual(intercept,new Float32Array(12));
  }finally{layer.dispose();}
});
