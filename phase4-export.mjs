/** Creates the traceability manifest for one ExoArc review export. */
export function createReviewExportManifest({
  report,
  stlFile,
  stlSha256,
  stlBytes,
  generatedAt = new Date().toISOString()
} = {}) {
  const validated = Boolean(report?.clearance?.verified && !report?.clearance?.warning);
  const limitations = Array.isArray(report?.limitations) ? [...report.limitations] : [];
  if (!validated && !limitations.includes('Saída exportada como estudo; revisão profissional obrigatória')) {
    limitations.push('Saída exportada como estudo; revisão profissional obrigatória');
  }
  return {
    schemaVersion: 1,
    artifact: 'exoarc-review-export',
    generatedAt,
    jaw: report?.jaw ?? null,
    units: report?.units ?? 'mm',
    validated,
    files: {
      stl: stlFile ?? null,
      report: report?.jaw ? `relatorio-geometrico-${report.jaw}.json` : 'relatorio-geometrico.json',
      protocol: report?.jaw ? `ficha-cirurgica-${report.jaw}.html` : 'ficha-cirurgica.html',
      manifest: report?.jaw ? `manifesto-revisao-${report.jaw}.json` : 'manifesto-revisao.json'
    },
    stl: {
      sha256: stlSha256 ?? null,
      bytes: Number.isFinite(Number(stlBytes)) ? Number(stlBytes) : null,
      verification: report?.export?.verification ?? report?.exportVerification ?? null
    },
    surfaceFit: report?.surfaceFitSummary ?? null,
    quality: report?.qualitySummary ?? null,
    gingivaThickness: report?.gingivaThickness ?? null,
    reproducibility: report?.reproducibility ?? null,
    geometry: report?.geometry ? {
      triangles: report.geometry.triangles ?? null,
      closed: report.geometry.closed ?? null,
      boundsMm: report.geometry.boundsMm ?? null
    } : null,
    limitations
  };
}

