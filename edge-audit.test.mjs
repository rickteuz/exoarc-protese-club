import test from 'node:test';
import assert from 'node:assert/strict';
import Module from './geometry-deps/node_modules/manifold-3d/manifold.js';
import {auditMesh} from './mesh-audit.mjs';

test('reports long sharp cube edges while not reporting edges on a finely tessellated sphere',async()=>{
  const engine=await Module();engine.setup();
  const solids=[engine.Manifold.cube([10,10,10],true),engine.Manifold.sphere(5,48)];
  try{
    const reports=solids.map(s=>{
      const mesh=s.getMesh(),vertices=new Float32Array(mesh.numVert*3);
      for(let i=0;i<mesh.numVert;i++)vertices.set(mesh.vertProperties.slice(i*mesh.numProp,i*mesh.numProp+3),i*3);
      return auditMesh(vertices,mesh.triVerts);
    });
    assert(reports[0].sharpEdges.count>=12,'cube edges should be flagged for inspection');
    assert.equal(reports[1].sharpEdges.count,0,'smooth sphere should not be mistaken for a sharp cube');
  }finally{solids.forEach(s=>s.delete());}
});

test('accounts for sharp edges shorter than the reporting threshold',async()=>{
  const engine=await Module();engine.setup();
  const cube=engine.Manifold.cube([.1,.1,.1],true);
  try{
    const mesh=cube.getMesh(),vertices=new Float32Array(mesh.numVert*3);
    for(let i=0;i<mesh.numVert;i++)vertices.set(mesh.vertProperties.slice(i*mesh.numProp,i*mesh.numProp+3),i*3);
    const report=auditMesh(vertices,mesh.triVerts);
    assert(report.sharpEdges.shortCount>=12,'short edges must remain visible to the audit');
  }finally{cube.delete();}
});
