import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from './vendor/three/build/three.module.js';
import { evaluateProsthesisFit } from './prosthesis-fit.mjs';

function boxTriangles(minX, maxX, minY, maxY, minZ, maxZ) {
  const geo = new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ);
  geo.translate((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  const nonIndexed = geo.toNonIndexed();
  const arr = new Float32Array(nonIndexed.attributes.position.array);
  geo.dispose();
  nonIndexed.dispose();
  return arr;
}

test('approves prosthesis fit when upper bar and screw channels stay cleanly inside with >= 1 mm wall', () => {
  // Prosthesis block covering X[-20,20], Y[0,12], Z[-6,6]
  const prosthesisTriangles = boxTriangles(-20, 20, 0, 12, -6, 6);
  // Upper bar vertices safely inside at Y=5..7, Z=-1.5..1.5
  const barVerts = new Float32Array([
    -12, 5.5, 0,  -6, 6.0, 0,  0, 6.0, 0,  6, 6.0, 0,  12, 5.5, 0,
    -12, 6.5, 1,   0, 6.5, -1, 12, 6.5, 1
  ]);
  const cylinders = [
    { id: 1, basePosition: [-10, 1, 0], topPosition: [-10, 6.5, 0], axis: [0, 1, 0], heightMm: 5.5 },
    { id: 2, basePosition: [10, 1, 0], topPosition: [10, 6.5, 0], axis: [0, 1, 0], heightMm: 5.5 }
  ];
  const report = evaluateProsthesisFit({
    prosthesisTriangles,
    superstructureVertices: barVerts,
    cylinders,
    minWallMm: 1.0
  });
  assert.equal(report.overallStatus, 'pass');
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 0);
  assert.equal(report.channels.length, 2);
  assert(report.channels.every(c => c.status === 'ok' && c.occlusalWallMm >= 5));
});

test('flags error when upper bar protrudes outside the prosthesis envelope', () => {
  const prosthesisTriangles = boxTriangles(-20, 20, 0, 10, -5, 5);
  // Bar vertex poking 2.5 mm above the top of the prosthesis (Y=12.5)
  const barVerts = new Float32Array([
    -10, 5.0, 0,  0, 12.5, 0,  10, 5.0, 0
  ]);
  const cylinders = [
    { id: 1, basePosition: [-10, 1, 0], topPosition: [-10, 6.0, 0], axis: [0, 1, 0], heightMm: 5.0 },
    { id: 2, basePosition: [10, 1, 0], topPosition: [10, 6.0, 0], axis: [0, 1, 0], heightMm: 5.0 }
  ];
  const report = evaluateProsthesisFit({
    prosthesisTriangles,
    superstructureVertices: barVerts,
    cylinders,
    minWallMm: 1.0
  });
  assert.equal(report.overallStatus, 'error');
  assert(report.errorCount >= 1);
  assert(report.issues.some(i => i.kind === 'barProtrusion'));
  assert(report.worstProtrusionMm > 2.0);
});

test('flags warning when prosthesis wall over the bar is thinner than minWallMm', () => {
  const prosthesisTriangles = boxTriangles(-20, 20, 0, 10, -5, 5);
  // Bar vertex inside prosthesis, but only 0.4 mm below the occlusal surface (Y=9.6)
  const barVerts = new Float32Array([
    -10, 6.0, 0,  0, 9.6, 0,  10, 6.0, 0
  ]);
  const cylinders = [
    { id: 1, basePosition: [-10, 1, 0], topPosition: [-10, 6.0, 0], axis: [0, 1, 0], heightMm: 5.0 }
  ];
  const report = evaluateProsthesisFit({
    prosthesisTriangles,
    superstructureVertices: barVerts,
    cylinders,
    minWallMm: 1.0
  });
  assert.equal(report.overallStatus, 'warning');
  assert.equal(report.errorCount, 0);
  assert(report.warningCount >= 1);
  assert(report.issues.some(i => i.kind === 'thinProsthesisWall'));
});

test('never reports pass when upper bar has not been generated yet (missingSuperstructure)', () => {
  const prosthesisTriangles = boxTriangles(-20, 20, 0, 12, -6, 6);
  const cylinders = [
    { id: 1, basePosition: [-10, 1, 0], topPosition: [-10, 6.5, 0], axis: [0, 1, 0], heightMm: 5.5 },
    { id: 2, basePosition: [10, 1, 0], topPosition: [10, 6.5, 0], axis: [0, 1, 0], heightMm: 5.5 }
  ];
  const report = evaluateProsthesisFit({
    prosthesisTriangles,
    superstructureVertices: null,
    cylinders,
    minWallMm: 1.0
  });
  assert.equal(report.overallStatus, 'warning');
  assert.equal(report.warningCount, 1);
  assert(report.issues.some(i => i.kind === 'missingSuperstructure'));
  assert.equal(report.minWallFoundMm, null);
});
