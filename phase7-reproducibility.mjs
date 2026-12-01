/**
 * Builds a reproducibility record from the actual input files and planning
 * parameters. Hashes identify bytes; they do not infer anatomy or clinical fit.
 */
export async function createInputProvenance(entries = [], {cryptoProvider = globalThis.crypto} = {}) {
  const items = [];
  const issues = [];
  for (const entry of entries) {
    const file = entry?.file ?? entry;
    if (!file || typeof file.arrayBuffer !== 'function') {
      issues.push(`Arquivo ${entry?.name || 'sem nome'} não pôde ser lido.`);
      continue;
    }
    try {
      const bytes = await file.arrayBuffer();
      const digest = await cryptoProvider.subtle.digest('SHA-256', bytes);
      items.push({
        kind: entry?.kind || 'file',
        name: String(file.name || entry?.name || 'arquivo'),
        mimeType: file.type || entry?.mimeType || '',
        bytes: Number(file.size ?? bytes.byteLength),
        lastModified: Number.isFinite(Number(file.lastModified)) ? Number(file.lastModified) : null,
        sha256: Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
      });
    } catch {
      issues.push(`Não foi possível calcular o hash de ${file.name || entry?.name || 'arquivo'}.`);
    }
  }
  return {
    schemaVersion: 1,
    complete: items.length > 0 && issues.length === 0,
    items,
    issues,
    limitations: [
      'O hash identifica os bytes do arquivo, mas não valida a qualidade do exame ou a anatomia',
      'A reprodução exige os mesmos arquivos, parâmetros, unidade e revisão profissional'
    ]
  };
}

export function buildReproducibilityRecord({report = null, inputProvenance = null} = {}) {
  return {
    schemaVersion: 1,
    generatedAt: report?.generatedAt ?? null,
    jaw: report?.jaw ?? null,
    units: report?.units ?? 'mm',
    parameters: report?.parameters ?? null,
    placementMm: report?.placementMm ?? null,
    inputProvenance,
    limitations: [
      'Registro de rastreabilidade digital; não é validação clínica, metrológica ou de fabricação'
    ]
  };
}
