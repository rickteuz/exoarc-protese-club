import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const [index, app] = await Promise.all([
  readFile(new URL('./index.html', import.meta.url), 'utf8'),
  readFile(new URL('./app.js', import.meta.url), 'utf8')
]);

test('preview freshness tracks reference revisions without serializing STL buffers', () => {
  const source = app.slice(app.indexOf('function structureParameters()'),
    app.indexOf('function startBuild('));
  const signature = app.slice(app.indexOf('function signature()'),
    app.indexOf('function removeContactMarker('));
  const reference = { toJSON() { throw new Error('STL buffer was serialized'); } };
  const context = {
    surfaceRevision: 1, epoch: 1, unitsConfirmed: true,
    $: () => ({ value: 'lower' }),
    structureInput: () => ({ jaw: 'lower', width: 4, surface: reference, boneSurface: reference })
  };
  const stamp = () => runInNewContext(source + signature + 'signature()', context);
  const before = stamp();
  context.surfaceRevision++;
  assert.notEqual(stamp(), before);
});

test('switching the gingiva thickness map requests a new 3D frame', () => {
  const source = app.slice(app.indexOf('function setGingivaThicknessMap('),
    app.indexOf('function updateGingivaThicknessStatus('));
  let frames = 0;
  runInNewContext(source + 'setGingivaThicknessMap(true)', {
    gingivaThicknessMapActive: false,
    gingivaThicknessOverlay: null,
    gingivaThicknessMapData: null,
    updateGingivaThicknessMap() {},
    updateGingivaThicknessStatus() {},
    requestViewportRender() { frames++; }
  });
  assert.equal(frames, 1);
});

test('exposes independent visibility controls', () => {
  assert.match(index, /id="showToothNames"/);
  assert.match(app, /#showToothNames'\)\.onchange=layers/);
  for (const id of ['showPins', 'showMiniPillars', 'showPinNumbers', 'showMiniPillarNumbers']) {
    assert.match(index, new RegExp(`id="${id}"`));
    assert.match(app, new RegExp(`'${id}'`));
  }
  assert.match(app, /applyComponentLayers\(isolate\)/);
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

test('keeps buildGuidance inside the review context group by ignoring compact-rule dividers', () => {
  const start = app.indexOf("panel.innerHTML=`");
  const end = app.indexOf("$('#structureView').append(panel);", start);
  const template = app.slice(start, end);
  const majorRules = (template.match(/<div class="section-rule"><\/div>/g) || []).length;
  assert.equal(majorRules, 5);
  assert.match(app, /classList\.contains\('section-rule'\)&&!node\.classList\.contains\('compact-rule'\)/);
  assert.match(app, /if\(Array\.isArray\(diagnostics\?\.focusPoint\)&&diagnostics\.focusPoint\.length===3\)\{showContactMarker/);
});

test('uses in-app confirmation modal instead of native window.confirm', () => {
  assert.match(index, /id="systemConfirmOverlay"/);
  assert.match(app, /function openSystemConfirm\(/);
  assert.doesNotMatch(app, /window\.confirm\(/);
});

test('allows ruler points A and B on the active gingiva thickness map overlay', () => {
  assert.match(app, /if\(gingivaThicknessOverlay&&gingivaThicknessOverlay\.visible\)meshes\.push\(gingivaThicknessOverlay\)/);
  assert.match(app, /mesh!==plate&&mesh!==gingivaThicknessOverlay&&!surfaces\.includes\(mesh\)/);
});

test('shows glassmorphism build progress percentage and ETA during structure updates', () => {
  assert.match(index, /id="buildProgressPill"/);
  assert.match(index, /id="buildProgressPercent"/);
  assert.match(index, /id="buildProgressEta"/);
  assert.match(app, /if\(data\.type==='progress'\)\{updateBuildProgress\(data\.percent,data\.stage\);return;\}/);
});

test('highlights exact gingiva contact regions directly in red on the structure instead of a floating ring', () => {
  assert.doesNotMatch(app, /TorusGeometry\(2\.2/);
  assert.match(app, /surfaceCrossingPoints/);
  assert.match(app, /polygonOffset:true,polygonOffsetFactor:-2/);
});

test('exposes confirmed layer deletion inside the layers panel', () => {
  assert.match(app, /className='layer-delete-btn'/);
  assert.match(app, /async function deleteImportedLayer\(entry\)/);
  assert.match(app, /onDelete:\(\)=>deleteImportedLayer\(entry\)/);
});

test('allows placing screws and mini pillars on any visible anatomical STL surface including bone', () => {
  assert.match(app, /function planningSurfaces\(\)\{[\s\S]*for\(const entry of importedSTLLayers\)[\s\S]*list\.push\(entry\.mesh\)/);
});

test('persists the generated structure STL on save and restores it without auto-rebuilding on reload', () => {
  assert.match(app, /kind:'generated-structure'/);
  assert.match(app, /async function restoreSavedStructureMesh\(asset,savedStructure\)/);
  assert.doesNotMatch(app, /if\(saved\.hasPreview\)setTimeout\(\(\)=>startBuild\(\),150\)/);
});

test('warns the user before discarding manual curve edits when adding, moving, reordering, or deleting screws', () => {
  assert.match(app, /function hasManualCurveEdits\(\)/);
  assert.match(app, /async function confirmCurveResetIfNeeded\(/);
  assert.match(app, /confirmCurveResetIfNeeded\('adicionar um novo parafuso'\)/);
  assert.match(app, /confirmCurveResetIfNeeded\('mover este parafuso'\)/);
  assert.match(app, /confirmCurveResetIfNeeded\('alterar a ordem dos parafusos'\)/);
});

test('exposes visual superstructure bar models, TiBase toggle, calibrated Ø5mm/1.5mm cup, and Singular STL loader', () => {
  assert.match(app, /data-bar-model="square"/);
  assert.match(app, /data-bar-model="serrated"/);
  assert.match(app, /data-bar-model="ringed"/);
  assert.match(app, /data-bar-model="hexagonal"/);
  assert.match(app, /cupInnerDiameterMm:4\.1,cupWallThicknessMm:\.45/);
  assert.match(app, /function startSuperstructureBuild\(\)/);
  assert.match(app, /function exportSuperstructureStl\(\)/);
  assert.match(index, /id="miniPillarShowToggle"/);
  assert.match(index, /id="showTiBasesToggle"/);
  assert.match(index, /id="miniPillarCupStandard"/);
});

test('exposes top quick-action hover diameter gauge tool for circular parts', () => {
  assert.match(index, /id="diameterToolBtn"[^>]*data-tool="diameter"/);
  assert.match(index, /id="diameterReadout"/);
  assert.match(app, /function updateDiameterGaugeHover\(event\)/);
  assert.match(app, /measureCoaxialFeature/);
});

test('exposes prosthesis fit test card with 3D channels, issue focus, and exploded view slider', () => {
  assert.match(app, /id="runProsthesisFitBtn"/);
  assert.match(app, /id="explodedViewRange"/);
  assert.match(app, /function runProsthesisFitTest\(\)/);
  assert.match(app, /function applyExplodedView\(/);
});

test('keeps manufacturing STL export blocked while clinical release is unavailable', () => {
  assert.match(index, /id="professionalReviewAcknowledged"/);
  assert.match(index, /id="exportManufacturingPlate"[^>]*disabled/);
  assert.match(app, /gate\?\.clinicalReleaseEligible/);
  assert.match(app, /if\(manufacturing&&!gate\?\.clinicalReleaseEligible\)/);
  assert.doesNotMatch(index, /Ciente dos riscos e falhas — liberar STL de fabricação/);
  assert.doesNotMatch(index, /Isenção Integral de Responsabilidade/);
});

test('exposes Aa text-scale toggle and touch-safe viewport guards', () => {
  assert.match(index, /id="textScaleToggle"/);
  assert.match(app, /multiTouchGesture/);
});
