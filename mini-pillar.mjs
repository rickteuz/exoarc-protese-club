/**
 * Dimensional contract for the mini-pillar cup/head interface.
 *
 * The values in this module describe what was reported by the user and what
 * was visible in the supplied drawing. They are intentionally kept separate
 * from the generated mesh: the drawing still needs professional confirmation
 * before these values can be treated as manufacturing dimensions.
 */

export const MINI_PILLAR_SPEC_VERSION = 1;
export const MINI_PILLAR_WALL_THICKNESS_OPTIONS_MM = Object.freeze([1.5, 2, 2.5]);
export const MINI_PILLAR_DIAMETER_REFERENCES = Object.freeze(['unknown', 'diameter', 'circumference']);

export const DEFAULT_MINI_PILLAR_SPEC = Object.freeze({
  version: MINI_PILLAR_SPEC_VERSION,
  outerDimensionMm: 5,
  outerDimensionReference: 'circumference',
  centralBoreMm: 2.5,
  wallThicknessMm: 1.5,
  wallThicknessOptionsMm: MINI_PILLAR_WALL_THICKNESS_OPTIONS_MM,
  threadDesignation: 'M1.4 × 0.3',
  source: 'user-provided-and-reference-drawing',
  dimensionStatus: 'pending-confirmation',
  manufacturingJoin: 'pending-confirmation'
});

const finite = value => Number.isFinite(Number(value));

/**
 * Returns a serialisable spec while preserving unknown/provisional status.
 * No value is inferred from the word “circunferência”.
 */
export function createMiniPillarSpec(input = {}) {
  const source = input || {};
  const wallOptions = Array.isArray(source.wallThicknessOptionsMm) && source.wallThicknessOptionsMm.length
    ? source.wallThicknessOptionsMm.map(Number).filter(Number.isFinite)
    : [...MINI_PILLAR_WALL_THICKNESS_OPTIONS_MM];
  const wallThickness = finite(source.wallThicknessMm)
    ? Number(source.wallThicknessMm)
    : Number(DEFAULT_MINI_PILLAR_SPEC.wallThicknessMm);
  const outerDimensionMm = finite(source.outerDimensionMm) ? Number(source.outerDimensionMm) : DEFAULT_MINI_PILLAR_SPEC.outerDimensionMm;
  const outerDimensionReference = MINI_PILLAR_DIAMETER_REFERENCES.includes(source.outerDimensionReference)
      ? source.outerDimensionReference
      : DEFAULT_MINI_PILLAR_SPEC.outerDimensionReference;
  const outerDiameterMm = outerDimensionReference === 'circumference'
    ? outerDimensionMm / Math.PI
    : outerDimensionMm;
  return {
    version: MINI_PILLAR_SPEC_VERSION,
    outerDimensionMm,
    outerDimensionReference,
    outerDiameterMm,
    centralBoreMm: finite(source.centralBoreMm) ? Number(source.centralBoreMm) : DEFAULT_MINI_PILLAR_SPEC.centralBoreMm,
    wallThicknessMm: wallThickness,
    wallThicknessOptionsMm: [...new Set(wallOptions)].sort((a, b) => a - b),
    threadDesignation: typeof source.threadDesignation === 'string' && source.threadDesignation.trim()
      ? source.threadDesignation.trim()
      : DEFAULT_MINI_PILLAR_SPEC.threadDesignation,
    source: typeof source.source === 'string' && source.source.trim() ? source.source.trim() : DEFAULT_MINI_PILLAR_SPEC.source,
    dimensionStatus: typeof source.dimensionStatus === 'string' && source.dimensionStatus.trim()
      ? source.dimensionStatus.trim()
      : DEFAULT_MINI_PILLAR_SPEC.dimensionStatus,
    manufacturingJoin: typeof source.manufacturingJoin === 'string' && source.manufacturingJoin.trim()
      ? source.manufacturingJoin.trim()
      : DEFAULT_MINI_PILLAR_SPEC.manufacturingJoin
  };
}

export function validateMiniPillarSpec(input) {
  const spec = createMiniPillarSpec(input);
  const errors = [];
  const warnings = [];
  if (!finite(spec.outerDimensionMm) || spec.outerDimensionMm <= 0 || spec.outerDimensionMm > 20) {
    errors.push('A dimensão externa deve estar entre 0 e 20 mm.');
  }
  if (!finite(spec.centralBoreMm) || spec.centralBoreMm <= 0 || spec.centralBoreMm > 16) {
    errors.push('O furo central deve estar entre 0 e 16 mm.');
  }
  if (spec.centralBoreMm >= spec.outerDiameterMm) {
    errors.push(`O furo central de ${spec.centralBoreMm} mm é maior ou igual ao diâmetro externo calculado de ${spec.outerDiameterMm.toFixed(2)} mm.`);
  }
  if (!finite(spec.wallThicknessMm) || spec.wallThicknessMm <= 0 || spec.wallThicknessMm >= spec.outerDiameterMm / 2) {
    errors.push('A espessura da parede precisa ser positiva e menor que a metade do diâmetro externo calculado.');
  }
  if (!spec.wallThicknessOptionsMm.includes(spec.wallThicknessMm)) {
    warnings.push('A espessura escolhida não está entre as opções informadas.');
  }
  if (spec.outerDimensionReference === 'unknown') {
    warnings.push('Ainda não foi confirmado se a dimensão externa representa diâmetro ou circunferência.');
  }
  if (spec.dimensionStatus !== 'confirmed') {
    warnings.push('As dimensões continuam pendentes de confirmação no desenho original/CAD.');
  }
  if (spec.manufacturingJoin === 'pending-confirmation') {
    warnings.push('A forma de união (cimentação ou solda) ainda não foi confirmada.');
  }
  return {spec, valid: errors.length === 0, errors, warnings};
}

