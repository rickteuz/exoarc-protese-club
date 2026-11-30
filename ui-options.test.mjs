import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [index, app] = await Promise.all([
  readFile(new URL('./index.html', import.meta.url), 'utf8'),
  readFile(new URL('./app.js', import.meta.url), 'utf8')
]);

test('exposes independent visibility controls', () => {
  assert.match(index, /id="showToothNames"/);
  assert.match(app, /#showToothNames'\)\.onchange=layers/);
  assert.match(app, /#showPinNumbers'\)\.onchange=layers/);
  assert.match(app, /pinNumberLabel/);
});

test('keeps the reference screw catalog presets', () => {
  for (const diameter of ['1.2', '2.0', '2.3', '2.4', '2.7']) {
    assert.match(app, new RegExp(`'${diameter}':\\[`));
  }
  assert.match(index, /id="screwPreset"/);
  assert.match(app, /applyScrewPreset/);
});

test('shows the autorrosqueante catalog when the screw tool is active', () => {
  assert.match(index, /id="screwInsertDock"/);
  assert.match(index, /id="screwInsertCards"/);
  assert.match(index, /data-panel-tab="pins">Parafusos/);
  assert.match(index, /data-side-action="pins"[\s\S]*<small>Parafusos<\/small>/);
  assert.match(app, /renderScrewInsertCards/);
  assert.match(app, /screwCatalogThumb/);
  assert.match(app, /entry\.length-6/);
  assert.match(app, /closeScrewInsertDock/);
  assert.match(app, /syncScrewInsertDock\(\)/);
});

test('maps the FDI tooth names used by the anatomical model', () => {
  for (const name of ['upper-right-central-incisor', 'upper-left-first-molar', 'lower-right-canine']) {
    assert.match(app, new RegExp(`'${name}'`));
  }
  assert.match(app, /buildToothLabels/);
});

test('keeps imported STL surfaces visible from both sides and aligns views', () => {
  assert.match(app, /side:THREE\.DoubleSide/);
  assert.match(app, /viewBasisFromSize\(size\.toArray\(\)\)/);
  assert.match(app, /viewBasis\[b\.dataset\.view\]/);
});

test('orients placed pins toward viewer ray and relieves contact inside structure without altering screw offset', () => {
  assert.match(app, /normal\.dot\(ray\.ray\.direction\)>0/);
  assert.match(app, /adaptStructureRelief/);
  assert.match(app, /localReliefMm/);
  assert.match(app, /showContactMarker/);
  assert.doesNotMatch(app, /elevatePinOnly/);
});

test('dispatches actionable clash guidance and locks validated export when penetration exceeds threshold', () => {
  assert.match(app, /if\(penetration\)\{[\s\S]*\$\('#exportPlate'\)\.disabled=true;[\s\S]*renderClashGuidance\(box,/);
});
