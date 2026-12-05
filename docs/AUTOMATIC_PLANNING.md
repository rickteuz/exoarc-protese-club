# Planejamento automático incremental

## Objetivo

O ExoArc mantém o fluxo existente (importar arquivos, posicionar componentes,
gerar prévia, revisar e exportar) e acrescenta uma leitura automática do estado
do caso. A análise não substitui a revisão profissional, não aprova fabricação e
não bloqueia a prévia.

## O que é detectado automaticamente

- presença da superfície externa da gengiva;
- presença de superfície interna: STL ósseo, DICOM/SEG ou superfície DICOM
  derivada por limiar;
- unidade em milímetros e confirmação do alinhamento;
- disponibilidade e qualidade da medição de espessura da gengiva;
- quantidade de parafusos e mini pilares posicionados;
- existência de uma prévia atualizada.

Ao montar várias camadas STL, o nome do arquivo sugere automaticamente o papel
(`Gengiva`, `Osso`, `Nervo`, `Prótese` ou `Fixadores`). A camada mostra a origem da
sugestão — detectada, restaurada ou confirmada manualmente — e arquivos sem pista
ficam explicitamente marcados para confirmação.

Quando o caso contém apenas uma malha STL sem nome informativo, ela é sugerida como
arcada de referência com baixa confiança. Isso mantém o fluxo rápido sem assumir a
anatomia: o cartão da camada mostra “confirme o tipo” e o seletor continua disponível.
Com várias malhas sem marcadores, nenhuma é escolhida automaticamente; o profissional
define a função de cada uma. Essa classificação é heurística por nome, não uma
segmentação anatômica e não deve ser usada como validação clínica isolada.

Ao abrir a ficha de um parafuso ou mini pilar, o corte 2D segue o eixo selecionado
e a câmera é centralizada no ponto sem alterar a posição do componente.

O resumo aparece no painel **Análise automática**. Cada linha usa uma linguagem
curta: **Pronto**, **Conferir** ou **Pendente**. Quando há uma pendência, o painel
mostra somente o próximo passo mais útil; os controles atuais continuam no mesmo
lugar.

### Medição por hover no DICOM

Com o mapa de espessura ativo, passe o cursor sobre a gengiva para exibir a linha
amarela entre a superfície externa e o limite interno, além do valor local em
milímetros. Se o volume DICOM estiver desenhado à frente do STL, o editor usa o
ponto de gengiva mais próximo do raio e identifica a leitura como **ponto próximo
na gengiva**; isso evita exigir que o profissional desligue camadas apenas para
medir. A referência continua explícita no cartão (osso STL ou limite interno
DICOM/SEG) e a leitura permanece uma medida para conferência, não uma liberação
clínica.

O painel do planejamento e a lista de camadas têm rolagem independente. O menu de
marcações do exame DICOM permanece oculto no fluxo normal: o exame inicia na vista
3D e o seletor inferior abre cortes somente quando necessário. Ao clicar em
**Ampliar e marcar** em um corte, a ficha de marcação abre como modal centralizado
no viewport, com altura máxima da janela e rolagem interna, para não deslocar o
editor nem ficar escondida atrás da barra inferior.

## Regras de segurança

1. DICOM/SEG só conta como referência confirmada quando o registro estiver
   confirmado no caso.
2. Um STL ósseo exige unidade em mm confirmada antes da comparação.
3. Uma superfície DICOM derivada por limiar é uma referência de estudo e deve ser
   conferida no corte 2D.
4. Espessura parcial ou pontos incertos permanecem como **Conferir**; nunca são
   apresentados como aprovação clínica.
5. A decisão clínica, a conferência da anatomia e a liberação para fabricação
   continuam sob responsabilidade do profissional.

## Implementação

As regras puras ficam em `automatic-planning.mjs` e são cobertas por
`automatic-planning.test.mjs`. O `app.js` apenas coleta o estado que já existe no
visualizador e atualiza o cartão, sem duplicar cálculos geométricos nem alterar
os botões de importação, geração ou exportação.

O relatório JSON também registra `automaticPlanning.surfaceClassification`, com
arquivo, papel sugerido, confiança, modo (`automatic`, `restored` ou `manual`) e o
motivo exibido na interface. Assim, a revisão posterior consegue distinguir uma
decisão do sistema de uma confirmação feita pelo profissional.
