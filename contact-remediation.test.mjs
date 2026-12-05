import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseContactRemediation } from './contact-remediation.mjs';

const pins = [
  { number: 5, position: [0, 0, 0] },
  { number: 6, position: [20, 0, 0] },
];
const miniPillars = [
  { id: 4, position: [10, 0, 0] },
];

test('classifies contact under a mini pillar strictly as gingiva (never bone)', () => {
  const plan = diagnoseContactRemediation({
    point: [10.8, 0, 0.4],
    pins,
    miniPillars,
    depthMm: 0.24,
    targetSurface: 'gingiva',
    inBoneSleeve: false,
  });
  assert.equal(plan.kind, 'miniPillar');
  assert.equal(plan.surface, 'gingiva');
  assert.match(plan.kicker, /Gengiva · Mini pilar 4/);
  assert.match(plan.title, /Mini pilar 4 tocando a gengiva/);
  assert.equal(plan.actions[0].type, 'spanVertical');
  assert.equal(plan.actions[0].spanKey, '5-6');
  assert(plan.actions.some((a) => a.type === 'moveMiniPillar' && a.pillarId === 4));
  assert(plan.actions.some((a) => a.type === 'plateOffset'));
});

test('classifies collar contact around a screw as screwSeat on gingiva', () => {
  const plan = diagnoseContactRemediation({
    point: [1.2, 0, 0.5],
    pins,
    miniPillars,
    depthMm: 0.18,
    targetSurface: 'gingiva',
    inBoneSleeve: false,
  });
  assert.equal(plan.kind, 'screwSeat');
  assert.equal(plan.surface, 'gingiva');
  assert.match(plan.kicker, /Gengiva · Estrutura ao redor do Parafuso 5/);
  assert.equal(plan.actions[0].type, 'pinHeight');
  assert.equal(plan.actions[0].pinNumber, 5);
  assert(plan.actions.some((a) => a.type === 'movePin' && a.pinNumber === 5));
});

test('classifies mid-span bar contact as barSpan on gingiva', () => {
  const plan = diagnoseContactRemediation({
    point: [5, 0, 0],
    pins,
    miniPillars: [],
    depthMm: 0.3,
    targetSurface: 'gingiva',
    inBoneSleeve: false,
  });
  assert.equal(plan.kind, 'barSpan');
  assert.equal(plan.surface, 'gingiva');
  assert.match(plan.title, /Barra tocando a gengiva/);
  assert.equal(plan.actions[0].type, 'spanVertical');
  assert(plan.actions.some((a) => a.type === 'spanBend' && a.delta < 0));
  assert(plan.actions.some((a) => a.type === 'spanBend' && a.delta > 0));
});

test('classifies bone-sleeve contact strictly as sleeve on bone', () => {
  const plan = diagnoseContactRemediation({
    point: [0.5, -2, 0],
    pins,
    miniPillars,
    depthMm: 0.12,
    targetSurface: 'bone',
    inBoneSleeve: true,
    sleevePinIndex: 1,
  });
  assert.equal(plan.kind, 'sleeve');
  assert.equal(plan.surface, 'bone');
  assert.match(plan.kicker, /Osso · Apoio ao redor do Parafuso 5/);
  assert.equal(plan.actions[0].type, 'boneClearance');
  assert(plan.actions.some((a) => a.type === 'pinHeight' && a.pinNumber === 5));
  assert(plan.actions.some((a) => a.type === 'crossSection'));
});

test('falls back to structureGeneral when no pins or pillars are nearby', () => {
  const plan = diagnoseContactRemediation({
    point: [50, 0, 0],
    pins: [],
    miniPillars: [],
    depthMm: 0.2,
    targetSurface: 'gingiva',
  });
  assert.equal(plan.kind, 'structureGeneral');
  assert.equal(plan.surface, 'gingiva');
  assert.equal(plan.actions[0].type, 'plateOffset');
});
