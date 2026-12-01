/**
 * Consolidates post-generation mesh evidence into an explicit quality gate.
 * This is a digital review aid only; it never implies clinical or manufacturing approval.
 */
export function summarizeMeshQuality({
  audit = null,
  geometry = null,
  surfaceFitSummary = null,
  clearance = null,
  exportInfo = null
} = {}) {
  const source = audit ?? geometry ?? {};
  const bounds = source.boundsMm;
  const finiteBounds = Array.isArray(bounds?.min) && Array.isArray(bounds?.max)
    && [...bounds.min, ...bounds.max].length === 6
    && [...bounds.min, ...bounds.max].every(Number.isFinite);
  const geometryIntegrity = Boolean(
    source.closed === true
    && source.consistentWinding !== false
    && Number(source.invalidEdges ?? 0) === 0
    && Number(source.degenerateTriangles ?? 0) === 0
    && Number(source.triangles ?? 0) > 0
    && finiteBounds
    && Number(source.signedVolumeMm3) > 0
  );
  const surfaceAvailable = surfaceFitSummary?.surfaceAvailable === true;
  const penetration = surfaceFitSummary?.penetration === true || Boolean(clearance?.warning);
  const clearanceVerified = Boolean(clearance?.verified && !clearance?.warning && !penetration);
  const hashValid = typeof exportInfo?.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(exportInfo.sha256);
  const bytesValid = Number.isFinite(Number(exportInfo?.bytes)) && Number(exportInfo.bytes) > 0;
  const verificationFailed = Boolean(exportInfo?.verification && exportInfo.verification.valid !== true);
  const exported = hashValid && bytesValid && !verificationFailed;
  const checks = [
    {key:'geometry', label:'Malha fechada, orientada e sem faces/arestas inválidas', status:geometryIntegrity?'pass':'fail'},
    {key:'surface', label:'Superfície STL de referência disponível', status:surfaceAvailable?'pass':'fail'},
    {key:'clearance', label:'Folga sem invasão acima do limite amostrado', status:penetration?'fail':clearanceVerified?'pass':'review'},
    {key:'export', label:'STL exportado e reaberto pelo verificador independente', status:verificationFailed?'fail':exported?'pass':'review'}
  ];
  const status = !geometryIntegrity || !surfaceAvailable || penetration || verificationFailed
    ? 'blocked'
    : checks.every(check => check.status === 'pass')
      ? 'review'
      : 'pending';
  const issues = checks.filter(check => check.status !== 'pass').map(check => check.label);
  return {
    status,
    label: status === 'blocked'
      ? 'Qualidade bloqueada · corrija os alertas'
      : status === 'pending'
        ? 'Qualidade pendente · conclua a revisão digital'
        : 'Qualidade digital conferida · revisão profissional obrigatória',
    geometryIntegrity,
    surfaceAvailable,
    clearanceVerified,
    exported,
    checks,
    issues,
    limitations: [
      'A auditoria não comprova espessura mínima global, acabamento ou encaixe físico',
      'A revisão digital não é validação clínica nem aprovação para fabricação'
    ]
  };
}
