/**
 * Digital safety gate for a patient-specific planning/fabrication candidate.
 * It intentionally does not claim clinical validation or regulatory approval.
 */
export const CLINICAL_READINESS_SCHEMA = 'exoarc-clinical-readiness-1';

const finite = value => Number.isFinite(Number(value));

export function evaluateClinicalReadiness({
  unitsConfirmed = false,
  patientContextConfirmed = false,
  registrationConfirmed = false,
  geometryAudit = null,
  surfaceFitSummary = null,
  clearance = null,
  gingivaThickness = null,
  componentDefinitions = null,
  stalePreview = false,
  exportVerification = null,
  professionalReviewAcknowledged = false,
  clinicalValidationCompleted = false,
  minimumGingivaCoverage = 0.8,
  minimumThicknessSamples = 50
} = {}) {
  const blockers = [];
  const warnings = [];
  if (!unitsConfirmed) blockers.push('Unidade do STL não confirmada em milímetros.');
  if (!patientContextConfirmed) blockers.push('Paciente e caso clínico não estão confirmados.');
  if (!registrationConfirmed) blockers.push('O alinhamento entre as superfícies ainda não foi confirmado.');
  if (geometryAudit?.closed !== true || geometryAudit?.consistentWinding === false) blockers.push('A malha da estrutura não passou na auditoria de fechamento/orientação.');
  if (surfaceFitSummary?.surfaceAvailable !== true) blockers.push('Não existe uma superfície anatômica de referência validada para o encaixe.');
  if (surfaceFitSummary?.penetration === true || clearance?.warning === true || clearance?.verified !== true) blockers.push('A folga anatômica não está liberada: existe invasão ou a amostragem é insuficiente.');
  if (!gingivaThickness || !['measured', 'review'].includes(gingivaThickness.status)) blockers.push('A espessura da gengiva não foi medida com uma referência interna.');
  if (gingivaThickness && Number(gingivaThickness.coverage ?? 0) < minimumGingivaCoverage) blockers.push(`A cobertura da medição gengival está abaixo de ${(minimumGingivaCoverage * 100).toFixed(0)}%.`);
  if (gingivaThickness && Number(gingivaThickness.measuredSamples ?? 0) < minimumThicknessSamples) blockers.push('A medição gengival tem poucos pontos para liberar fabricação.');
  if (componentDefinitions?.manufacturingReady !== true) blockers.push(...(componentDefinitions?.blockers || ['As definições dos componentes não estão liberadas para fabricação.']));
  if (stalePreview) blockers.push('A estrutura foi alterada depois da última geração.');
  if (exportVerification && exportVerification.valid !== true) blockers.push('O STL exportado não passou na verificação independente.');
  if (!professionalReviewAcknowledged) warnings.push('A revisão profissional ainda não foi registrada.');
  if (!clinicalValidationCompleted) warnings.push('A validação clínica real ainda não foi concluída.');
  if (!finite(gingivaThickness?.minMm) || !finite(gingivaThickness?.maxMm)) warnings.push('A faixa de espessura não está completa.');
  const digitalManufacturingEligible = blockers.length === 0;
  return {
    schemaVersion: CLINICAL_READINESS_SCHEMA,
    status: digitalManufacturingEligible ? 'review' : 'blocked',
    digitalManufacturingEligible,
    clinicalReleaseEligible: digitalManufacturingEligible && professionalReviewAcknowledged && clinicalValidationCompleted,
    blockers: [...new Set(blockers)],
    warnings: [...new Set(warnings)],
    checks: {
      unitsConfirmed: Boolean(unitsConfirmed),
      patientContextConfirmed: Boolean(patientContextConfirmed),
      registrationConfirmed: Boolean(registrationConfirmed),
      geometryClosed: geometryAudit?.closed === true,
      surfaceAvailable: surfaceFitSummary?.surfaceAvailable === true,
      clearanceVerified: Boolean(clearance?.verified && !clearance?.warning),
      gingivaMeasured: ['measured', 'review'].includes(gingivaThickness?.status),
      componentsResolved: componentDefinitions?.manufacturingReady === true,
      previewCurrent: !stalePreview,
      clinicalValidationCompleted: Boolean(clinicalValidationCompleted)
    },
    limitations: [
      'Este gate é uma barreira digital de segurança; não certifica o produto, a fabricação ou o uso clínico.',
      'A aprovação final depende de validação clínica, regulatória, metrológica e do processo de fabricação.'
    ]
  };
}
