function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMm(value, decimals = 1) {
  return Number.isFinite(Number(value)) ? `${Number(value).toFixed(decimals)} mm` : '—';
}

/**
 * Generates a self-contained printable surgical protocol HTML sheet.
 */
export function buildSurgicalProtocolHtml({
  caseName,
  jaw,
  generatedAt,
  parameters = {},
  pins = [],
  clearance = null,
  exportInfo = null,
  planningReview = []
}) {
  const jawLabel = jaw === 'upper' ? 'Arcada Superior' : 'Arcada Inferior';
  const safeCase = escapeHtml(caseName || 'Caso sem nome');
  const dateLabel = escapeHtml(generatedAt ? new Date(generatedAt).toLocaleString('pt-BR') : new Date().toLocaleString('pt-BR'));

  const pinRows = pins.map((pin, idx) => {
    const diameter = Number(pin.diameter || 2.4).toFixed(1).replace('.', ',');
    const length = Number(pin.length || 12);
    const height = Number(pin.heightOffset || 0).toFixed(1);
    const roleLabel = pin.role === 'support' ? 'Apoio elevado' : 'Fixação / furo';
    return `<tr>
      <td>${idx + 1}</td>
      <td>Parafuso ${escapeHtml(pin.number)}</td>
      <td>Ø ${diameter} × ${length} mm</td>
      <td>${escapeHtml(height)} mm</td>
      <td>${escapeHtml(roleLabel)}</td>
    </tr>`;
  }).join('');

  const minClearance = Number.isFinite(clearance?.minDistanceMm)
    ? `${clearance.minDistanceMm.toFixed(2)} mm`
    : 'Não amostrado';

  const exportBlock = exportInfo
    ? `<p><strong>Arquivo STL:</strong> ${escapeHtml(exportInfo.file)}<br><strong>SHA-256:</strong> <code>${escapeHtml(exportInfo.sha256)}</code></p>`
    : '<p>STL ainda não exportado nesta sessão.</p>';

  const reviewRows = planningReview.map((item, index) => `<tr>
    <td>${index + 1}</td><td>${escapeHtml(item.label || `${item.kind === 'miniPillar' ? 'Mini pilar' : 'Parafuso'} ${item.number ?? ''}`)}</td>
    <td>${formatMm(item.gingivaThicknessMm, 2)}</td><td>${formatMm(item.distanceToBoneMm, 2)}</td>
    <td>${Number.isFinite(Number(item.angleDeg)) ? `${Number(item.angleDeg).toFixed(1).replace('.', ',')}°` : '—'}</td>
    <td>${formatMm(item.estimatedDepthMm, 2)}</td><td>${escapeHtml(item.status === 'measured' ? 'Medido' : item.status === 'review' ? 'Conferir' : 'Sem medição')}</td>
  </tr>`).join('');

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<title>Ficha Cirúrgica · ${safeCase}</title>
<style>
  body { font-family: "Segoe UI", Arial, sans-serif; color: #1f1715; background: #faf7f5; margin: 32px; line-height: 1.5; }
  header { border-bottom: 2px solid #8a3520; padding-bottom: 12px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: baseline; }
  h1 { margin: 0; font-size: 20px; color: #4e1a10; }
  .meta { font-size: 12px; color: #6c5750; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 24px; }
  .card { background: #fff; border: 1px solid #e2d5ce; border-radius: 10px; padding: 12px 14px; }
  .card span { display: block; font-size: 11px; text-transform: uppercase; color: #7b645c; }
  .card strong { font-size: 16px; color: #2b1814; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 24px; background: #fff; border-radius: 10px; overflow: hidden; border: 1px solid #e2d5ce; }
  th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid #efe6e0; font-size: 13px; }
  th { background: #f3eae5; font-size: 11px; text-transform: uppercase; color: #5c443c; }
  .disclaimer { font-size: 11px; color: #6c5750; border-top: 1px solid #e2d5ce; padding-top: 12px; }
  @media print { body { margin: 16px; background: #fff; } .no-print { display: none; } }
</style>
</head>
<body>
  <header>
    <div>
      <h1>PRÓTESE CLUB · Exo Implant CAD</h1>
      <div class="meta">Ficha Resumo do Planejamento Protético · ${safeCase} (${escapeHtml(jawLabel)})</div>
    </div>
    <div class="meta">${dateLabel}</div>
  </header>

  <div class="grid">
    <div class="card"><span>Largura da Barra</span><strong>${formatMm(parameters.width)}</strong></div>
    <div class="card"><span>Espessura da Barra</span><strong>${formatMm(parameters.thickness)}</strong></div>
    <div class="card"><span>Arruela Externa</span><strong>${formatMm(parameters.washerOuter)}</strong></div>
    <div class="card"><span>Diâmetro do Furo</span><strong>${formatMm(parameters.hole)}</strong></div>
    <div class="card"><span>Afastamento / Folga</span><strong>${formatMm(parameters.offset)}</strong></div>
    <div class="card"><span>Folga Mín. Amostrada</span><strong>${escapeHtml(minClearance)}</strong></div>
  </div>

  <table>
    <thead>
      <tr><th>Ordem</th><th>Identificação</th><th>Medida do Parafuso</th><th>Deslocamento Eixo</th><th>Função</th></tr>
    </thead>
    <tbody>${pinRows || '<tr><td colspan="5">Nenhum parafuso posicionado.</td></tr>'}</tbody>
  </table>

  <h2>Revisão local dos pontos</h2>
  <table>
    <thead><tr><th>Ordem</th><th>Ponto</th><th>Gengiva</th><th>Ponto → osso</th><th>Ângulo</th><th>Profundidade nominal</th><th>Status</th></tr></thead>
    <tbody>${reviewRows || '<tr><td colspan="7">Nenhuma medição local disponível.</td></tr>'}</tbody>
  </table>

  <div class="card" style="margin-bottom: 20px;">
    <span>Rastreabilidade</span>
    ${exportBlock}
  </div>

  <p class="disclaimer">Documento auxiliar gerado pelo Exo Implant CAD. As medidas refletem o planejamento digital atual e não substituem conferência clínica e metrológica do responsável técnico antes da cirurgia.</p>
  <button class="no-print" onclick="window.print()">Imprimir / Salvar PDF</button>
</body>
</html>`;
}
