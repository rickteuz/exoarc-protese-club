import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from './geometry-deps/node_modules/three/build/three.module.js';
import {STLLoader} from './geometry-deps/node_modules/three/examples/jsm/loaders/STLLoader.js';
import {fitBmf24Geometry} from './screw-model.mjs';

test('nivela o topo da cabeça do parafuso com a face da arruela',()=>{
  const bytes=fs.readFileSync('./assets/pin-models/bmf24-12mm.bin');
  const source=new STLLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  const geometry=fitBmf24Geometry(source,12,2.4,12);
  assert(Math.abs(geometry.boundingBox.max.y)<1e-4,`head top is ${geometry.boundingBox.max.y.toFixed(4)} mm above the seat plane`);
  assert(geometry.boundingBox.min.y<-13,'shaft and head dimensions must remain unchanged');
  source.dispose();
});
