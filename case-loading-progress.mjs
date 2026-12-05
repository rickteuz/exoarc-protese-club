export function formatBytesPtBr(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export function createCaseProgressTracker() {
  let percent = 0;
  const clamp = (value) => {
    const next = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
    if (next > percent) percent = next;
    return percent;
  };
  return {
    get percent() { return percent; },
    reset() { percent = 0; return 0; },
    setStage(targetPercent) { return clamp(targetPercent); },
    setDownloadProgress({ loadedBytes = 0, totalBytes = 0, completedFiles = 0, totalFiles = 0, startPercent = 16, endPercent = 78 } = {}) {
      let ratio = 0;
      if (totalBytes > 0) {
        ratio = Math.max(0, Math.min(1, loadedBytes / totalBytes));
      } else if (totalFiles > 0) {
        ratio = Math.max(0, Math.min(1, completedFiles / totalFiles));
      }
      return clamp(startPercent + (endPercent - startPercent) * ratio);
    },
    complete() { percent = 100; return 100; },
  };
}
