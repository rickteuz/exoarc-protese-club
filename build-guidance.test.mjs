import assert from 'node:assert/strict';
import { buildFailureGuidance } from './build-guidance.mjs';

const integrity = buildFailureGuidance('Falha de integridade: 4 faces degeneradas.', [1.2, 1.1, 1.3]);
assert.match(integrity.detail, /3 afastamentos próximos/);
assert.doesNotMatch(integrity.detail, /0,1 mm/);
assert.deepEqual(integrity.actions.map(action => action[1]), ['pins', 'width']);

const disconnected = buildFailureGuidance('A estrutura ficou desconectada.');
assert.equal(disconnected.actions[1][1], 'width');
const close = buildFailureGuidance('Pontos consecutivos próximos demais.');
assert.equal(close.actions[0][1], 'pins');
const dimensions = buildFailureGuidance('Confira as dimensões: o furo deve ser menor que a largura.');
assert.deepEqual(dimensions.actions.map(action => action[1]), ['hole', 'width']);
assert.equal(buildFailureGuidance('Escolha entre 2 e 24 pontos na mesma arcada.').actions[0][1], 'pins');
const orientation = buildFailureGuidance('Inclinações opostas entre os pinos 2 e 3. Ajuste a orientação dos pinos consecutivos.');
assert.match(orientation.detail, /pinos 2 e 3/);
assert.equal(orientation.actions[0][1], 'autoOrientation');
assert.equal(orientation.actions[1][1], 'orientation');
assert.equal(orientation.steps.length, 3);
const surface = buildFailureGuidance('Contato com a superfície do STL: folga mínima estimada -0.12 mm. Aumente o afastamento.');
assert.equal(surface.actions[0][1], 'offset');
assert.match(surface.title, /entrou na superfície/);

const splitBore = buildFailureGuidance('A estrutura ficou desconectada em 2 partes.', [], {
  kind: 'disconnected',
  partCount: 2,
  splitByBores: true,
  nearestLabel: 'Parafuso 4',
  nearestRole: 'fixation',
  focusPoint: [1, 2, 3],
});
assert.match(splitBore.detail, /2 partes/);
assert.match(splitBore.detail, /Parafuso 4/);
assert.equal(splitBore.actions[0][1], 'width');
assert.equal(splitBore.actions[1][1], 'hole');

const detachedPillar = buildFailureGuidance('A estrutura ficou desconectada em 2 partes.', [], {
  kind: 'disconnected',
  partCount: 2,
  splitByBores: false,
  nearestLabel: 'Mini pilar 2',
  nearestRole: 'miniPillar',
  focusPoint: [4, 5, 6],
});
assert.match(detachedPillar.detail, /Mini pilar 2/);
assert.match(detachedPillar.why, /mini pilar/i);
assert.equal(detachedPillar.actions[0][1], 'pins');
