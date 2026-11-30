import test from 'node:test';
import assert from 'node:assert/strict';
import {matchPatientAssets} from './dicom-patient-match.mjs';

test('confirma quando o identificador do caso aparece no STL', () => {
  const result = matchPatientAssets({casePatientId:'PC-01',dicomPatientId:'PC-01',stlNames:['PC-01_gengiva.stl']});
  assert.equal(result.state, 'match');
});

test('sinaliza identificador explícito divergente', () => {
  const result = matchPatientAssets({casePatientId:'PC-01',dicomPatientId:'PC-01',stlNames:['PC-99_gengiva.stl']});
  assert.equal(result.state, 'mismatch');
});

test('não adivinha para nomes genéricos', () => {
  const result = matchPatientAssets({casePatientId:'PC-01',dicomPatientId:'PC-01',stlNames:['gengiva.stl','nervo.stl']});
  assert.equal(result.state, 'unknown');
});
