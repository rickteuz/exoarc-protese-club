---
resumo: "Nome e geometria do Fixador do mini pilar no editor de projeção 3D."
---

# Fixador do mini pilar

## Objetivo

Nome usado no sistema: **Fixador do mini pilar**. Trata-se de um encaixe individual em forma de copo, ligado ao eixo de um ponto de fixação. Tem interior aberto, fundo fechado, bordas arredondadas e acompanha o posicionamento e a inclinação do pino. A transição do assento se alarga até envolver a base do fixador, que fica embutida 0,8 mm; o modelador booleano une ambos em uma única malha contínua, sem uma peça solta ou apenas apoiada por uma face plana.

## Referência e limites

`PROTESE.stl` foi escolhido como referência visual. O arquivo corresponde à prótese completa; não é um desenho técnico do Fixador do mini pilar isolado nem identifica fabricante, plataforma, conexão, tolerância ou dimensão nominal. Portanto, o sistema gera uma geometria paramétrica genérica para estudo. Não se deve interpretar os valores padrão como especificação de implante ou como autorização para fabricação/uso clínico.

## Fluxo no editor

1. Na etapa **Pinos**, selecionar um ponto de fixação.
2. Usar **Adicionar Fixador do mini pilar**.
3. Ajustar altura, diâmetro externo da base e diâmetro externo da borda.
4. Reposicionar ou inclinar o pino com as ferramentas já existentes. O Fixador do mini pilar é solidário ao pino e herda sua transformação; não possui movimentação independente.
5. Gerar/atualizar a prévia. O Fixador do mini pilar é unido à estrutura, acompanha o percurso adaptado à superfície de referência (priorizando gengiva quando identificada) e entra nas verificações e avisos da malha.

O furo axial atravessa a estrutura de base e termina antes do fundo do copo; assim, o piso permanece fechado. A parede e o fundo são dimensionados automaticamente (até 0,8 mm, reduzidos para dimensões pequenas) e os cantos internos/externos são arredondados. Os diâmetros configurados devem superar o diâmetro do furo em ao menos 0,4 mm. Valores atuais de partida: altura 3 mm, base 6 mm e borda externa 5,4 mm, ajustados em relação ao furo atual quando o copo é criado.

## Persistência

Cada pino pode armazenar `prostheticConnector` com `height`, `baseDiameter` e `topDiameter`. Os campos são preservados no histórico de desfazer/refazer da sessão e nos parâmetros do relatório geométrico. O editor não oferece salvar/abrir projetos `.r3d`.

## Revisão antes da fabricação

Confirmar com o responsável clínico/laboratorial o sistema de implante, plataforma, perfil de emergência, dimensões e folgas. Também são necessárias validação de encaixe, resistência, material, processo de fabricação e tolerâncias. A checagem geométrica do aplicativo não substitui essas validações.

---
📌 **Conexão Cérebro:** [[000_Hub_Protese_Club]]
