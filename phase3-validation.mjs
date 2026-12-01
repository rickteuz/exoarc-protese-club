/**
 * Consolidates the independent STL-fit evidence shown by the editor.
 * This module does not infer anatomy and does not turn a geometric sample
 * into clinical or manufacturing approval.
 */

export function summarizeSurfaceFit({
  surfaceFit = null,
  surfaceClearanceMm = null,
  surfaceClearanceWarning = false,
  clearance = null,
  audit = null
} = {}) {
  const anchors = Array.isArray(surfaceFit?.anchors) ? surfaceFit.anchors : [];
  const projectionOffsets = anchors
    .map(anchor => Number(anchor?.projectionOffsetMm))
    .filter(Number.isFinite);
  const minProjectionOffsetMm = projectionOffsets.length ? Math.min(...projectionOffsets) : null;
  const maxProjectionOffsetMm = projectionOffsets.length ? Math.max(...projectionOffsets) : null;
  const surfaceAvailable = Boolean(surfaceFit?.enabled && anchors.length);
  const penetration = Boolean(surfaceClearanceWarning)
    || (Number.isFinite(Number(surfaceClearanceMm)) && Number(surfaceClearanceMm) < -0.05)
    || Boolean(clearance?.warning);
  const issues = [];
  if (!surfaceAvailable) issues.push('superfície STL de referência indisponível');
  if (penetration) issues.push('possível invasão da superfície de referência');
  if (surfaceFit?.clinicallyValidated !== true) issues.push('sem validação clínica');
  if (audit?.closed === false) issues.push('malha aberta');
  const status = !surfaceAvailable || penetration ? 'blocked' : 'review';
  return {
    status,
    label: status === 'blocked' ? 'Verificação bloqueada' : 'Verificação geométrica disponível · revisão obrigatória',
    surfaceAvailable,
    anchorCount: anchors.length,
    minProjectionOffsetMm,
    maxProjectionOffsetMm,
    surfaceClearanceMm: Number.isFinite(Number(surfaceClearanceMm)) ? Number(surfaceClearanceMm) : null,
    penetration,
    clinicallyValidated: false,
    issues
  };
}

