import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCaseProgressTracker, formatBytesPtBr } from './case-loading-progress.mjs';

test('formats byte sizes cleanly in PT-BR', () => {
  assert.equal(formatBytesPtBr(0), '0 B');
  assert.equal(formatBytesPtBr(512), '512 B');
  assert.equal(formatBytesPtBr(15360), '15 KB');
  assert.equal(formatBytesPtBr(14.2 * 1024 * 1024), '14,2 MB');
});

test('keeps loading percentage monotonic across stages and byte downloads', () => {
  const tracker = createCaseProgressTracker();
  assert.equal(tracker.setStage(5), 5);
  assert.equal(tracker.setStage(16), 16);
  // Never moves backwards
  assert.equal(tracker.setStage(10), 16);
  const half = tracker.setDownloadProgress({ loadedBytes: 500, totalBytes: 1000 });
  assert.equal(half, 47);
  assert.equal(tracker.setDownloadProgress({ loadedBytes: 100, totalBytes: 1000 }), 47);
  assert.equal(tracker.setDownloadProgress({ loadedBytes: 1000, totalBytes: 1000 }), 78);
  assert.equal(tracker.setStage(95), 95);
  assert.equal(tracker.complete(), 100);
  assert.equal(tracker.reset(), 0);
});

test('falls back to file count when totalBytes is unknown', () => {
  const tracker = createCaseProgressTracker();
  assert.equal(tracker.setDownloadProgress({ completedFiles: 2, totalFiles: 4 }), 47);
  assert.equal(tracker.setDownloadProgress({ completedFiles: 4, totalFiles: 4 }), 78);
});

test('exposes translucent skull loading overlay, glassmorphism indicator, and collapsed sidebars by default in index.html', async () => {
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  assert.match(html, /class="workspace left-closed right-closed"/);
  assert.match(html, /id="caseLoadingOverlay"/);
  assert.match(html, /class="skull-wireframe-stage"/);
  assert.match(html, /id="caseLoadingPercent"/);
  assert.match(html, /id="caseLoadingBar"[^>]*role="progressbar"/);
  assert.match(html, /id="caseLoadingStep"/);
});
