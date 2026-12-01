import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReproducibilityRecord, createInputProvenance} from './phase7-reproducibility.mjs';

const fakeFile = (name, content) => ({name, type: 'model/stl', size: content.byteLength, lastModified: 123, arrayBuffer: async () => content});

test('registra hashes reais dos arquivos de entrada e não nomes apenas', async () => {
  const first = new TextEncoder().encode('stl-a');
  const second = new TextEncoder().encode('dicom-b');
  const result = await createInputProvenance([
    {kind: 'stl-layer', file: fakeFile('gengiva.stl', first)},
    {kind: 'dicom', file: fakeFile('exame.dcm', second)}
  ]);
  assert.equal(result.complete, true);
  assert.equal(result.items.length, 2);
  assert.match(result.items[0].sha256, /^[a-f0-9]{64}$/);
  assert.notEqual(result.items[0].sha256, result.items[1].sha256);
});

test('marca rastreabilidade incompleta quando um arquivo não pode ser lido', async () => {
  const result = await createInputProvenance([{kind: 'stl', name: 'indisponivel.stl'}]);
  assert.equal(result.complete, false);
  assert.equal(result.items.length, 0);
  assert.match(result.issues[0], /não pôde ser lido/i);
});

test('consolida parâmetros e posicionamento sem inventar uma aprovação', () => {
  const record = buildReproducibilityRecord({
    report: {generatedAt: '2026-11-30T12:00:00.000Z', jaw: 'lower', units: 'mm', parameters: {width: 4}, placementMm: [1, 2, 3]},
    inputProvenance: {complete: true, items: []}
  });
  assert.equal(record.jaw, 'lower');
  assert.deepEqual(record.placementMm, [1, 2, 3]);
  assert.match(record.limitations.join(' '), /não é validação clínica/i);
});
