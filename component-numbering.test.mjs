import test from 'node:test';
import assert from 'node:assert/strict';
import { compactScrewNumbers, compactMiniPillarNumbers, remapCurveEdits } from './component-numbering.mjs';

test('removing a screw closes its number gap without changing the route order', () => {
  const route = [3, 1, 4].map(number => ({ userData: { number } }));
  const { changes, numberMap } = compactScrewNumbers(route);
  assert.deepEqual(route.map(pin => pin.userData.number), [2, 1, 3]);
  assert.deepEqual(changes, [route[0], route[2]]);
  assert.deepEqual([...numberMap], [[1, 1], [3, 2], [4, 3]]);
  assert.deepEqual(remapCurveEdits({ '3:4': 1.2, 'v:4:1': 0.4, 'r:1:3': [0.2, 0.8], 'p:2:3': 0.3 }, numberMap), {
    '2:3': 1.2, 'v:3:1': 0.4, 'r:1:2': [0.2, 0.8],
  });
});

test('removing a mini pillar closes its number gap without changing its placement order', () => {
  const pillars = [{ id: 4 }, { id: 1 }, { id: 3 }];
  const changes = compactMiniPillarNumbers(pillars);
  assert.deepEqual(pillars.map(pillar => pillar.id), [3, 1, 2]);
  assert.deepEqual(changes, [pillars[2], pillars[0]]);
});

test('empty components remain ready to restart numbering at one', () => {
  assert.deepEqual(compactScrewNumbers([]).changes, []);
  assert.deepEqual(compactMiniPillarNumbers([]), []);
});
