import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveComponentDefinitions } from './component-catalog.mjs';

test('keeps the reported 5 mm mini-pillar dimension as circumference', () => {
  const result = resolveComponentDefinitions({pins: [{screwCatalogCode: '2424034'}], miniPillars: [{id: 1}]});
  assert.equal(result.reportedMiniPillar.outerDimensionReference, 'circumference');
  assert.equal(result.reportedMiniPillar.outerDimensionMm, 5);
  assert.equal(result.manufacturingReady, false);
  assert(result.blockers.some(message => /CAD|furo central/i.test(message)));
});

test('resolves known screw catalog entries and flags unknown entries', () => {
  const known = resolveComponentDefinitions({pins: [{screwCatalogCode: '2424022'}]});
  assert.equal(known.screws[0].lengthMm, 6);
  const unknown = resolveComponentDefinitions({pins: [{screwCatalogCode: 'unknown'}]});
  assert.equal(unknown.manufacturingReady, false);
  assert.match(unknown.blockers.join(' '), /catálogo/i);
});
