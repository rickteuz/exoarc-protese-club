import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyStlLayer } from './surface-classification.mjs';

test('classifica gengiva e osso por nomes em português', () => {
  assert.equal(classifyStlLayer('GENGIVA ENVIAR.stl').role, 'gingiva');
  assert.equal(classifyStlLayer('Mandíbula paciente.stl').role, 'bone');
});

test('preserva o pareamento histórico de MD.stl', () => {
  const paired = classifyStlLayer('MD.stl', { allNames: ['MD.stl', 'Mandibula enviar.stl'] });
  const standalone = classifyStlLayer('MD.stl', { allNames: ['MD.stl'] });
  assert.equal(paired.role, 'variant');
  assert.equal(standalone.role, 'bone');
});

test('marca arquivo sem pista como confirmação necessária', () => {
  const result = classifyStlLayer('camada-07.stl');
  assert.equal(result.role, 'reference');
  assert.equal(result.confidence < .5, true);
  assert.match(result.reason, /confirme/);
});

test('não escolhe uma entre várias malhas sem marcador', () => {
  const result = classifyStlLayer('camada-07.stl', { allNames: ['camada-07.stl', 'camada-08.stl'] });
  assert.equal(result.role, 'other');
  assert.equal(result.confidence < .5, true);
});
