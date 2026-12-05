# Documentação regulatória e de qualidade

Este documento descreve o sistema de qualidade necessário para o ExoArc e não é uma declaração de conformidade regulatória. A finalidade atual do produto é apoiar o planejamento, a revisão profissional e a preparação de um candidato digital de fabricação. A decisão clínica, a liberação do dispositivo e a responsabilidade técnica continuam fora do software até que a validação correspondente seja concluída.

## Finalidade pretendida e limites

- entrada: arquivos STL, DICOM/SEG e parâmetros de componentes rastreáveis;
- processamento: registro, colocação de componentes, geração da barra, medições e verificações digitais;
- saídas: ficha de revisão, relatório auditável, STL de estudo e STL candidato à fabricação;
- não permitido: declarar segurança clínica, substituir o planejamento do profissional, aprovar um implante ou liberar um produto sem revisão e validação independentes.

## Registros que cada caso deve manter

1. identificador do paciente e do caso, com controle de acesso;
2. hashes e nomes dos arquivos de entrada;
3. unidade, orientação e transformação de registro utilizadas;
4. catálogo e versão dos parafusos e mini pilares;
5. posições, eixos, angulações e profundidades dos componentes;
6. medição da gengiva, referência interna usada, cobertura e pontos incertos;
7. auditoria geométrica, folgas, invasões e avisos;
8. versão do software, parâmetros da barra e assinatura da prévia;
9. verificação independente do STL exportado;
10. identidade do revisor, data, decisão e justificativas.

## Controles implementados no software

- gates separados para STL de estudo e candidato digital de fabricação;
- bloqueio quando unidade, contexto do caso, registro, malha, superfície, folga, espessura, componentes ou prévia estão incompletos;
- revalidação quando a estrutura, os mini pilares ou a barra mudam;
- catálogo versionado e bloqueio de componentes sem CAD controlado do fabricante;
- hash, manifesto de reprodutibilidade e verificação independente do STL;
- exportação sem marcar o arquivo como clinicamente validado;
- mensagens de revisão profissional e limitações exibidas no fluxo.

### Segurança das bordas da estrutura

- os perfis da barra, assentos, transições de arruela e cabeças dos mini pilares usam raio nominal mínimo de **0,30 mm**, limitado apenas quando a dimensão selecionada não comporta esse raio;
- a base de cada apoio ósseo continua sendo amostrada na topografia do osso, sem arredondar para dentro da superfície de referência;
- a auditoria da malha registra `edgeSafety`, separa facetas curtas de tesselação de uma aresta realmente viva e bloqueia a prévia/exportação quando encontra uma descontinuidade longa;
- esse raio é um requisito geométrico do candidato digital, não substitui a inspeção da peça fabricada, tolerâncias do processo ou a liberação do responsável técnico.

## Plano de verificação e validação

### Verificação de software

- testes unitários para geometria, malha fechada, folga, componentes, espessura, exportação e segurança;
- testes de integração com casos sintéticos e casos anonimizados;
- teste de regressão a cada alteração de geometria, catálogo ou exportador;
- revisão de dependências, vulnerabilidades e logs de build.

### Validação do processo

- comparação STL–DICOM em casos de referência com erro máximo definido;
- comparação da barra com CAD controlado e peça física medida;
- avaliação de contração, deformação, tolerância, encaixe, resistência e esterilização quando aplicáveis;
- estudo de repetibilidade entre operadores e entre versões do software;
- validação clínica retrospectiva/prospectiva e aprovação do responsável técnico.

## Gestão de risco e mudanças

Cada risco deve ter causa, efeito, gravidade, probabilidade, detecção, controle, evidência e risco residual. Mudanças em algoritmo, catálogo, parâmetros de fabricação, dependências ou infraestrutura exigem análise de impacto, testes, revisão e identificação de versão. Nenhuma alteração deve apagar o manifesto de um caso já exportado.

## Referências para o plano regulatório

O responsável regulatório deve confirmar a classificação e os requisitos aplicáveis antes de qualquer uso clínico. Como pontos de partida, consulte a [RDC Anvisa 848/2024](https://www.gov.br/anvisa/pt-br/assuntos/noticias-anvisa/2024/norma-sobre-requisitos-de-seguranca-para-dispositivos-medicos-entra-em-vigor), o [manual da Anvisa para software como dispositivo médico](https://www.gov.br/anvisa/pt-br/centraisdeconteudo/publicacoes/produtos-para-a-saude/manuais/manual-regularizacao-gquip), a [RDC Anvisa 665/2022](https://www.gov.br/anvisa/pt-br/assuntos/noticias-anvisa/2022/rdc-665-de-2022), a [lista de normas técnicas reconhecidas pela Anvisa](https://www.gov.br/anvisa/pt-br/assuntos/produtosparasaude/lista-de-normas-tecnicas-reconhecidas) e as orientações da [ANPD sobre proteção de dados](https://www.gov.br/anpd/pt-br/perguntas-frequentes.pdf). A aplicabilidade precisa ser confirmada por profissional regulatório e pelo responsável técnico do produto.

## Critério de liberação

O sistema só pode ser tratado como pronto para uso clínico depois que o uso pretendido, a classificação regulatória, o sistema de qualidade, a gestão de risco, o processo de fabricação, a validação clínica e a aprovação profissional estiverem documentados. Até lá, o produto é um sistema de planejamento e revisão com exportação digital condicionada aos gates.
