import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeMeshQuality} from './phase5-quality.mjs';

const audit={closed:true,consistentWinding:true,invalidEdges:0,degenerateTriangles:0,triangles:20,signedVolumeMm3:12,boundsMm:{min:[0,0,0],max:[4,4,2]}};
const surfaceFitSummary={surfaceAvailable:true,penetration:false};
const clearance={verified:true,warning:false};
const exportInfo={sha256:'a'.repeat(64),bytes:1024,verification:{valid:true}};

test('consolida a qualidade digital quando todos os sinais estão presentes',()=>{
  const result=summarizeMeshQuality({audit,surfaceFitSummary,clearance,exportInfo});
  assert.equal(result.status,'review');
  assert.equal(result.geometryIntegrity,true);
  assert.equal(result.exported,true);
  assert.ok(result.checks.every(check=>check.status==='pass'));
  assert.match(result.label,/revisão profissional/i);
});

test('bloqueia a qualidade quando a malha tem arestas inválidas',()=>{
  const result=summarizeMeshQuality({audit:{...audit,invalidEdges:2},surfaceFitSummary,clearance,exportInfo});
  assert.equal(result.status,'blocked');
  assert.equal(result.geometryIntegrity,false);
  assert.match(result.issues.join(' '),/Malha fechada/i);
});

test('bloqueia a qualidade quando o verificador independente rejeita o STL',()=>{
  const result=summarizeMeshQuality({audit,surfaceFitSummary,clearance,exportInfo:{...exportInfo,verification:{valid:false}}});
  assert.equal(result.status,'blocked');
  assert.equal(result.exported,false);
  assert.equal(result.checks.find(check=>check.key==='export').status,'fail');
});

test('não inventa folga ou exportação quando as evidências estão ausentes',()=>{
  const result=summarizeMeshQuality({audit,surfaceFitSummary:{surfaceAvailable:false,penetration:false}});
  assert.equal(result.status,'blocked');
  assert.equal(result.clearanceVerified,false);
  assert.equal(result.exported,false);
  assert.equal(result.checks.find(check=>check.key==='export').status,'review');
});
