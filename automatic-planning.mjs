/**
 * Regras pequenas e determinísticas para o resumo automático do planejamento.
 *
 * Esta camada não libera fabricação e não bloqueia a prévia. Ela apenas traduz
 * o estado técnico que já existe no visualizador para uma orientação simples
 * ao profissional. A decisão clínica continua sendo do responsável pelo caso.
 */

const CHECK_ORDER = ['anatomy', 'reference', 'alignment', 'thickness', 'components', 'preview'];

function check(key, label, status, detail, action = '') {
  return { key, label, status, detail, action };
}

function hasThicknessMeasurement(status) {
  return status === 'measured' || status === 'review';
}

/**
 * @param {object} input
 * @param {boolean} input.hasDicom
 * @param {boolean} input.hasGingiva
 * @param {boolean} input.hasBone
 * @param {boolean} input.hasDicomSeg
 * @param {boolean} input.registrationConfirmed
 * @param {boolean} input.unitsConfirmed
 * @param {number} input.componentCount
 * @param {boolean} input.previewReady
 * @param {'measured'|'review'|'unavailable'|'pending'} input.thicknessStatus
 * @returns {{status:string,label:string,summary:string,nextAction:string,checks:object[]}}
 */
export function analyzeAutomaticPlanning(input = {}) {
  const hasDicom = Boolean(input.hasDicom);
  const hasGingiva = Boolean(input.hasGingiva);
  const hasBone = Boolean(input.hasBone);
  const hasDicomSeg = Boolean(input.hasDicomSeg);
  const registrationConfirmed = Boolean(input.registrationConfirmed);
  const unitsConfirmed = Boolean(input.unitsConfirmed);
  const componentCount = Math.max(0, Number(input.componentCount) || 0);
  const previewReady = Boolean(input.previewReady);
  const thicknessStatus = input.thicknessStatus || 'pending';

  const checks = [
    hasGingiva
      ? check('anatomy', 'Superfície da gengiva', 'ready', 'STL da gengiva identificado e disponível para projeção.')
      : check('anatomy', 'Superfície da gengiva', 'action', 'Importe ou classifique um STL como gengiva para iniciar as medições.', 'Importar STL de gengiva'),
    hasBone || hasDicomSeg || hasDicom
      ? check('reference', 'Superfície interna', hasBone || hasDicomSeg ? 'ready' : 'review', hasBone ? 'STL ósseo disponível.' : hasDicomSeg ? 'Segmentação óssea DICOM/SEG disponível.' : 'DICOM disponível; a superfície interna é derivada pelo limiar e requer conferência.', hasBone || hasDicomSeg ? '' : 'Conferir limiar/corte 2D')
      : check('reference', 'Superfície interna', 'action', 'Adicione um STL ósseo ou DICOM/SEG para medir até o osso.', 'Importar osso ou DICOM'),
    (hasBone && unitsConfirmed && registrationConfirmed) || (!hasBone && (hasDicomSeg || hasDicom) && registrationConfirmed)
      ? check('alignment', 'Alinhamento e unidade', 'ready', hasBone ? 'STL ósseo em mm e pronto para comparação.' : 'Referência DICOM/SEG alinhada e confirmada.')
      : (hasBone || hasDicom || hasDicomSeg)
        ? check('alignment', 'Alinhamento e unidade', 'review', hasBone ? unitsConfirmed ? 'Mapa provisório disponível; confira e confirme o alinhamento dos STLs.' : 'Confirme a unidade do STL.' : 'Revise e confirme o alinhamento das referências.', hasBone ? unitsConfirmed ? 'Confirmar alinhamento dos STLs' : 'Confirmar unidade em mm' : 'Revisar alinhamento')
        : check('alignment', 'Alinhamento e unidade', 'pending', 'Será verificado automaticamente após carregar as superfícies.'),
    hasThicknessMeasurement(thicknessStatus)
      ? check('thickness', 'Espessura da gengiva', thicknessStatus === 'measured' ? 'ready' : 'review', thicknessStatus === 'measured' ? 'Medição local disponível.' : 'Medição disponível, mas há pontos que precisam de conferência no corte 2D.', thicknessStatus === 'measured' ? '' : 'Conferir pontos no corte 2D')
      : (hasGingiva && (hasBone || hasDicom || hasDicomSeg))
        ? check('thickness', 'Espessura da gengiva', 'review', 'As superfícies foram encontradas; confira o alinhamento e ative o mapa para medir localmente.', 'Revisar alinhamento')
        : check('thickness', 'Espessura da gengiva', 'pending', 'A medição aparece quando a gengiva e a superfície interna estiverem relacionadas.'),
    componentCount > 0
      ? check('components', 'Parafusos e mini pilares', 'ready', `${componentCount} componente${componentCount === 1 ? '' : 's'} posicionado${componentCount === 1 ? '' : 's'}.`)
      : check('components', 'Parafusos e mini pilares', 'pending', 'Nenhum componente foi posicionado ainda.', 'Adicionar parafuso ou mini pilar'),
    previewReady
      ? check('preview', 'Prévia da estrutura', 'ready', 'Prévia atual disponível para revisão.')
      : check('preview', 'Prévia da estrutura', 'pending', 'A prévia será atualizada pelo botão existente após posicionar os componentes.', 'Gerar prévia'),
  ];

  const firstAction = checks.find(item => item.action && item.status !== 'ready');
  const hasAction = checks.some(item => item.status === 'action');
  const hasReview = checks.some(item => item.status === 'review');
  const status = hasAction ? 'action' : hasReview ? 'review' : checks.every(item => item.status === 'ready') ? 'ready' : 'pending';
  const label = status === 'ready' ? 'Pronto para revisão' : status === 'review' ? 'Conferência recomendada' : status === 'action' ? 'Dados pendentes' : 'Aguardando dados';
  const summary = status === 'ready'
    ? 'Os dados disponíveis já podem ser conferidos no modelo, nos cortes e na ficha por componente.'
    : status === 'review'
      ? 'A análise encontrou dados suficientes, mas há itens que merecem conferência antes de exportar.'
      : status === 'action'
        ? 'O sistema detectou o próximo dado necessário e mantém a prévia e os controles atuais disponíveis.'
        : 'Carregue as superfícies do caso para que a análise seja preenchida automaticamente.';
  const nextAction = firstAction ? `${firstAction.action}: ${firstAction.detail}` : 'Confira o corte 2D, a tabela por componente e a revisão profissional.';

  return { status, label, summary, nextAction, checks: CHECK_ORDER.map(key => checks.find(item => item.key === key)).filter(Boolean) };
}
