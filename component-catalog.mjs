import { createMiniPillarSpec, validateMiniPillarSpec } from './mini-pillar.mjs';

/**
 * Component definitions used by the planner. These are traceable planning
 * definitions, not a substitute for the manufacturer's controlled CAD.
 */
export const COMPONENT_CATALOG_VERSION = '2026-12-02.1';

export const SCREW_CATALOG = Object.freeze([
  {code: '2424022', label: 'Parafuso autorrosqueante H6', diameterMm: 2.4, lengthMm: 6, source: 'catalogo-informado-pelo-projeto', manufacturerReferenceConfirmed: false},
  {code: '2424026', label: 'Parafuso autorrosqueante H8', diameterMm: 2.4, lengthMm: 8, source: 'catalogo-informado-pelo-projeto', manufacturerReferenceConfirmed: false},
  {code: '2424030', label: 'Parafuso autorrosqueante H10', diameterMm: 2.4, lengthMm: 10, source: 'catalogo-informado-pelo-projeto', manufacturerReferenceConfirmed: false},
  {code: '2424034', label: 'Parafuso autorrosqueante H12', diameterMm: 2.4, lengthMm: 12, source: 'catalogo-informado-pelo-projeto', manufacturerReferenceConfirmed: false}
]);

export const REPORTED_MINI_PILLAR = Object.freeze({
  id: 'mini-pilar-referenciado-5mm',
  outerDimensionMm: 5,
  outerDimensionReference: 'circumference',
  centralBoreMm: 2.5,
  wallThicknessOptionsMm: [1.5, 2, 2.5],
  threadDesignation: 'M1.4 x 0.3',
  source: 'desenho-e-medida-informados-no-projeto',
  manufacturerReferenceConfirmed: false
});

export function resolveComponentDefinitions({pins = [], miniPillars = []} = {}) {
  const screwCodes = [...new Set(pins.map(pin => pin?.screwCatalogCode).filter(Boolean))];
  const screws = screwCodes.map(code => SCREW_CATALOG.find(item => item.code === code) || {
    code,
    label: 'Parafuso sem item de catálogo resolvido',
    source: 'nao-resolvido',
    manufacturerReferenceConfirmed: false
  });
  const miniPillarSpec = createMiniPillarSpec(REPORTED_MINI_PILLAR);
  const miniPillarValidation = validateMiniPillarSpec({...miniPillarSpec, dimensionStatus: 'pending-confirmation'});
  const blockers = [];
  if (screws.some(item => item.source === 'nao-resolvido')) blockers.push('Existe parafuso sem item de catálogo resolvido.');
  if (!screws.length && pins.length) blockers.push('Os parafusos não possuem código de catálogo rastreável.');
  if (screws.some(item => item.manufacturerReferenceConfirmed !== true)) blockers.push('O CAD/desenho controlado do fabricante dos parafusos ainda não foi confirmado.');
  if (!REPORTED_MINI_PILLAR.manufacturerReferenceConfirmed) {
    blockers.push('A referência CAD do fabricante dos componentes ainda não foi confirmada.');
  }
  if (!miniPillarValidation.valid) {
    blockers.push(...miniPillarValidation.errors.map(error => `Mini pilar: ${error}`));
  }
  if (miniPillars.length && !miniPillarSpec.manufacturingJoin) {
    blockers.push('A forma de união do mini pilar à barra não foi definida.');
  }
  return {
    schemaVersion: COMPONENT_CATALOG_VERSION,
    screws,
    miniPillars: miniPillars.map(item => ({id: item.id, spec: miniPillarSpec})),
    reportedMiniPillar: miniPillarSpec,
    miniPillarValidation,
    manufacturingReady: blockers.length === 0,
    blockers,
    limitations: [
      'As medidas reportadas pelo projeto permanecem pendentes de confirmação em CAD controlado do fabricante.',
      'A dimensão externa de 5 mm foi registrada como circunferência; o furo de 2,5 mm não cabe nessa geometria sem revisão do desenho.'
    ]
  };
}
