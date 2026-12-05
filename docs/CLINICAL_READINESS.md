# Prontidão clínica e fabricação

Este documento define o que o ExoArc verifica digitalmente e o que continua dependendo de validação externa. O sistema pode influenciar o planejamento e gerar um candidato de fabricação, mas não transforma uma prévia em aprovação clínica automática.

## Dois níveis de saída

| Saída | Objetivo | Requisito |
| --- | --- | --- |
| STL de estudo | Exploração, revisão e demonstração | Pode ser baixado com aviso quando a malha passou na verificação digital básica |
| STL candidato à fabricação | Entrega para revisão do fluxo de fabricação | Gate digital concluído, rastreabilidade, superfície de referência, espessura medida, folga liberada, componentes rastreáveis e contexto de paciente/caso confirmado |

O segundo nível ainda não significa “liberado para paciente”. A propriedade `clinicalReleaseEligible` permanece falsa enquanto a validação clínica e a aprovação profissional não forem registradas.

## Gates digitais implementados

- unidade do STL confirmada em milímetros;
- paciente e caso identificados no contexto autenticado;
- registro entre superfícies confirmado;
- malha fechada, orientada e sem arestas inválidas;
- superfície anatômica de referência disponível;
- folga sem invasão acima do limite amostrado;
- espessura gengival medida entre gengiva externa e referência interna;
- cobertura e quantidade mínimas de pontos de espessura;
- catálogo de componentes rastreável;
- prévia atual, sem alterações pendentes;
- verificação independente do STL exportado;
- registro de revisão profissional.

## Definições dos componentes

Os parafusos H6, H8, H10 e H12 são registrados pelo código do catálogo informado no projeto e pelo diâmetro nominal de 2,4 mm. O mini pilar foi registrado com 5 mm como circunferência, furo de 2,5 mm e opções de parede de 1,5, 2 e 2,5 mm.

Essa combinação é dimensionalmente incompatível: a circunferência de 5 mm resulta em diâmetro externo aproximado de 1,59 mm, menor que o furo de 2,5 mm. Por segurança, a exportação para fabricação permanece bloqueada até a confirmação de um desenho CAD controlado do fabricante.

## Espessura da gengiva

A medição é descrita sempre como:

`gengiva externa → superfície óssea segmentada (STL)`

ou

`gengiva externa → limite interno da segmentação (DICOM/SEG)`.

O sistema informa cobertura, pontos incertos e faixa de valores. Um STL isolado de uma única superfície não fornece espessura interna.

## O que ainda exige validação externa

- tolerância STL–DICOM em casos de referência;
- erro de segmentação e registro;
- comparação com CAD e componentes físicos;
- impressão, contração, deformação e encaixe;
- resistência, torque e esterilização quando aplicáveis;
- validação clínica retrospectiva/prospectiva;
- documentação regulatória e sistema de qualidade.
