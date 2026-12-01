/**
 * Nominal dimensions for the anatomical support sleeve under a fixation screw.
 * These values describe the digital planning geometry only; they are not a
 * clinical or manufacturing tolerance specification.
 */
export const DEFAULT_BONE_SUPPORT = Object.freeze({
  enabled: true,
  clearanceMm: .10,
  innerClearanceMm: .15,
  outerMarginMm: .45,
  mergeMm: .05
});

const finite = value => Number.isFinite(Number(value));

export function deriveBoneSupportDimensions({
  screwDiameter,
  hole,
  clearanceMm = DEFAULT_BONE_SUPPORT.clearanceMm,
  innerClearanceMm = DEFAULT_BONE_SUPPORT.innerClearanceMm,
  outerMarginMm = DEFAULT_BONE_SUPPORT.outerMarginMm
} = {}) {
  if (![screwDiameter, hole, clearanceMm, innerClearanceMm, outerMarginMm].every(finite)) {
    throw new Error('Dimensões inválidas para o apoio cilíndrico.');
  }
  if (screwDiameter <= 0 || hole <= 0 || clearanceMm < 0 || innerClearanceMm < 0 || outerMarginMm <= 0) {
    throw new Error('Dimensões inválidas para o apoio cilíndrico.');
  }
  const innerDiameter = Math.max(hole, screwDiameter + 2 * innerClearanceMm);
  const outerDiameter = Math.max(innerDiameter + 2 * outerMarginMm, screwDiameter * 1.6);
  return {
    screwDiameter,
    innerDiameter,
    outerDiameter,
    innerRadius: innerDiameter / 2,
    outerRadius: outerDiameter / 2,
    clearanceMm,
    innerClearanceMm,
    outerMarginMm
  };
}

export function deriveBoneSupportHeight({ offsetMm, clearanceMm = DEFAULT_BONE_SUPPORT.clearanceMm, mergeMm = DEFAULT_BONE_SUPPORT.mergeMm } = {}) {
  if (![offsetMm, clearanceMm, mergeMm].every(finite) || offsetMm < 0 || clearanceMm < 0 || mergeMm < 0) {
    throw new Error('Afastamento inválido para o apoio cilíndrico.');
  }
  return Math.max(0, offsetMm - clearanceMm + mergeMm);
}
