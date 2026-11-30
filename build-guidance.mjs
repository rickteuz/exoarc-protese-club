export function buildFailureGuidance(error, attempts = []) {
  const message = String(error || 'Falha desconhecida.');
  if (message.includes('Escolha entre 2 e 24 pontos')) return {
    title: 'Faltam pinos nesta arcada',
    detail: 'Adicione pelo menos dois pinos na mesma arcada ou use o exemplo para iniciar.',
    actions: [['Adicionar pinos', 'pins']],
  };
  if (message.includes('furo deve ser menor que a largura')) return {
    title: 'O furo está maior que a barra',
    detail: 'Reduza o diâmetro do furo ou aumente a largura da estrutura. Depois, gere outra prévia.',
    actions: [['Ajustar furo', 'hole'], ['Ajustar largura', 'width']],
  };
  if (message.includes('Pontos consecutivos próximos')) return {
    title: 'Dois pinos estão próximos demais',
    detail: 'Selecione os pinos vizinhos no percurso e afaste um deles antes de gerar outra prévia.',
    actions: [['Revisar pinos', 'pins']],
  };
  if (message.includes('Contato com a superfície do STL')) return {
    title: 'A estrutura entrou na superfície do STL',
    detail: 'A verificação encontrou pontos da estrutura abaixo da superfície de referência. O sistema tentou afastamentos seguros automaticamente, mas ainda é necessário ajustar a folga ou revisar os pinos.',
    why: 'O percurso entre os pinos pode atravessar uma concavidade da gengiva, principalmente quando o afastamento é menor que a variação da malha.',
    steps: [
      'Aumente o afastamento da gengiva em pequenos passos, por exemplo 0,2 mm por vez.',
      'Se a estrutura continuar atravessando o modelo, use Mover na arcada para reposicionar os pinos sobre a superfície.',
      'Gere novamente e confirme a mensagem de folga antes de exportar.'
    ],
    actions: [['Ajustar afastamento', 'offset'], ['Revisar pinos', 'pins']],
  };
  if (message.includes('Inclinações opostas')) return {
    title: 'A orientação entre dois pinos ficou incompatível',
    detail: message.match(/pinos (\d+) e (\d+)/i)?.[0]
      ? `O motor detectou que ${message.match(/pinos (\d+) e (\d+)/i)[0]} apontam em sentidos quase opostos. A barra teria de torcer bruscamente entre eles e a malha não pode ser fechada com segurança.`
      : 'O motor detectou dois pinos consecutivos apontando em sentidos quase opostos. A barra teria de torcer bruscamente entre eles e a malha não pode ser fechada com segurança.',
    why: 'Isso geralmente acontece quando um pino foi inclinado para o lado contrário do percurso ou quando a ordem dos pinos não acompanha a arcada.',
    steps: [
      'Abra a aba Pinos e selecione o pino indicado na mensagem; use Inclinar para alinhar sua direção com o pino vizinho.',
      'Se a sequência estiver errada, use Antes no percurso ou Depois no percurso para corrigir a ordem.',
      'Gere a prévia novamente e confirme que os pinos consecutivos formam uma transição contínua.'
    ],
    actions: [['Corrigir orientação automaticamente', 'autoOrientation'], ['Ajustar inclinação manualmente', 'orientation'], ['Revisar ordem dos pinos', 'pins']],
  };
  if (message.includes('desconectada')) return {
    title: 'A estrutura ficou separada em partes',
    detail: 'Selecione um pino e use “Antes/Depois no percurso”. Se a ordem estiver correta, aumente a largura e gere outra prévia.',
    actions: [['Revisar percurso', 'pins'], ['Ajustar largura', 'width']],
  };
  if (message.includes('Falha de integridade') || message.includes('malha válida')) return {
    title: 'A malha ainda não fecha',
    detail: attempts.length > 1
      ? `O motor já tentou ${attempts.length} afastamentos próximos automaticamente. Selecione um pino, revise a ordem com “Antes/Depois no percurso” e confira a largura.`
      : 'Selecione um pino, revise a ordem com “Antes/Depois no percurso” e confira a largura.',
    actions: [['Revisar percurso', 'pins'], ['Ajustar largura', 'width']],
  };
  if (message.includes('Curva muito complexa')) return {
    title: 'O percurso está complexo para esta resolução',
    detail: 'Revise a ordem dos pinos e simplifique o percurso antes de gerar outra prévia.',
    actions: [['Revisar percurso', 'pins']],
  };
  return {
    title: 'Não foi possível gerar a prévia',
    detail: 'Confira os parâmetros da estrutura e os pinos. O motivo técnico aparece abaixo.',
    actions: [['Revisar parâmetros', 'width'], ['Revisar pinos', 'pins']],
  };
}
