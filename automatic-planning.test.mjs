import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAutomaticPlanning } from './automatic-planning.mjs';

test('análise automática orienta quando não há arquivos', () => {
  const result = analyzeAutomaticPlanning();
  assert.equal(result.status, 'action');
  assert.equal(result.checks.find(item => item.key === 'anatomy').status, 'action');
  assert.match(result.nextAction, /Importar STL/);
});

test('DICOM, gengiva, osso e componentes medidos ficam prontos para revisão', () => {
  const result = analyzeAutomaticPlanning({
    hasDicom: true,
    hasGingiva: true,
    hasBone: true,
    registrationConfirmed: true,
    unitsConfirmed: true,
    componentCount: 8,
    previewReady: true,
    thicknessStatus: 'measured',
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.checks.every(item => item.status === 'ready'), true);
});

test('STLs em mm mostram medição provisória até a confirmação do alinhamento', () => {
  const result = analyzeAutomaticPlanning({hasGingiva:true,hasBone:true,unitsConfirmed:true,registrationConfirmed:false,thicknessStatus:'review'});
  assert.equal(result.checks.find(item=>item.key==='alignment').status,'review');
  assert.match(result.nextAction,/Confirmar alinhamento dos STLs/);
});

test('DICOM sem confirmação não bloqueia e aponta a conferência', () => {
  const result = analyzeAutomaticPlanning({
    hasDicom: true,
    hasGingiva: true,
    hasDicomSeg: true,
    componentCount: 2,
    thicknessStatus: 'review',
  });
  assert.equal(result.status, 'review');
  assert.equal(result.checks.find(item => item.key === 'alignment').status, 'review');
  assert.match(result.nextAction, /Revisar alinhamento/);
});
