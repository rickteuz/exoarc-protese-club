# Editor de estruturas — protótipo

## Inicialização local

1. Restaure os pacotes com `npm ci` e `npm ci --prefix geometry-deps`.
2. Copie `.env.example` para `.env.local` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` do projeto ExoHG. Use somente a chave `sb_publishable_`; nunca coloque `service_role` no navegador.
3. Compile a central com `npm run build:portal`.
4. Sirva a pasta com `npm run serve:local` (porta 4175; use `PORT=4173` para escolher outra porta).

No Supabase, permita `http://127.0.0.1:4175/portal.html` e `http://localhost:4175/portal.html` em **Auth → URL Configuration → Redirect URLs**. Cadastre também o endereço de produção antes de publicar; os links de confirmação e recuperação voltam para a URL de onde o usuário iniciou o fluxo.

Abra http://127.0.0.1:4175/ para o editor 3D e http://127.0.0.1:4175/portal.html para login e central da clínica. Não abra os HTMLs como `file://`.

## Testes

Execute `npm test` para rodar a suíte automatizada do editor. O workflow do GitHub executa o mesmo comando em cada push para `main` e em pull requests.

O portal usa cadastro aberto, confirmação de e-mail conforme as configurações Auth do ExoHG e cadastro inicial do profissional/clínica. Na primeira versão, cada clínica é acessada pelo seu proprietário. Casos são registrados na central; o editor não oferece salvar ou abrir projetos `.r3d`.

## Fluxo

1. Ao abrir o editor, a aba **Estrutura** fica em destaque. **Largura da barra** e **Espessura** aparecem juntas no topo do painel de planejamento, com campo em milímetros e controle deslizante. Com uma prévia existente, arrastar qualquer uma dessas medidas atualiza a malha automaticamente após uma breve pausa; o botão manual continua disponível para repetir o cálculo.
2. Use a anatomia demonstrativa ou importe um STL e confirme sua unidade. Para experimentar, clique em **Usar exemplo com 9 pinos**.
3. Na aba **Pinos**, insira parafusos na ordem do percurso, na mesma arcada. O editor usa como padrão visual o modelo BMF24 fornecido, com rosca e encaixe cruzado na cabeça; há geometrias correspondentes para 6, 8, 10 e 12 mm. Comprimentos intermediários e diâmetros diferentes são adaptados proporcionalmente. O editor permite escolher medidas de catálogo (Ø1,2; Ø2,0; Ø2,3; Ø2,4; Ø2,7 mm) ou **Personalizado**. Esses valores são referências das imagens enviadas, não uma validação clínica ou uma recomendação de fabricante. Para subir ou descer um pino, use **Altura do pino**: o slider, os botões `−`/`+` e o campo em milímetros aplicam o deslocamento ao longo do eixo de inserção. `0 mm` mantém a superfície.
   Para reposicionar, selecione um pino e use **Mover na arcada**. Clique ou arraste diretamente sobre a superfície para escolher o novo ponto; a altura aplicada é preservada e a inclinação é mantida. Habilite **Alinhar ao mudar de superfície** para recalculá-la. Esc cancela o arraste. Os campos X, Y e Z continuam disponíveis para ajuste fino, quando necessário.
4. Selecione pontos de fixação ou apoios elevados. Na aba **Estrutura**, defina largura, espessura, diâmetro dos furos, afastamento e altura dos apoios. Em **Ø externo da arruela** e **Altura da arruela**, o sistema cria arruelas concêntricas iguais em todos os pontos. Ao importar camadas STL, nomes com gengiva, gingiva, gum, mucosa ou rebordo são sugeridos automaticamente como Gengiva. Confirme essa função no seletor da camada; se o nome não indicar a anatomia, marque a camada manualmente. A Gengiva selecionada passa a ser a base prioritária para posicionar os pinos, projetar o percurso, acompanhar o relevo e verificar contato/folga. A Arcada de referência é usada como alternativa quando nenhuma Gengiva está marcada. Alterar uma medida sinaliza que a prévia precisa ser atualizada.
5. Clique em **Gerar prévia** ou **Atualizar prévia**. Isole a peça para conferir furos e apoios. Se houver contato com a gengiva, o editor mostra o motivo e mantém o STL bloqueado.
   Depois de gerar, clique em **Mover no modelo 3D** e arraste os eixos ou edite X, Y, Z em milímetros. **Zerar deslocamento** retorna a peça à posição original.
6. Quando a verificação permitir, baixe o STL de estudo; a anatomia e os pinos não fazem parte desse arquivo.

**Mover** permite ajustar pelos eixos, com passo livre, 0,1, 0,01 ou 0,001 mm. Os campos numéricos mantêm seis casas na posição; isso não certifica precisão física. **Desfazer/Refazer** e Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y guardam até 50 estados de pinos e parâmetros na sessão. Use **Montar projeção com camadas STL** para carregar até 12 malhas da mesma arcada, definir a arcada de referência, ligar/desligar cada camada e ajustar a opacidade. As malhas STL importadas e o planejamento ficam na sessão do editor; exporte a estrutura pelo fluxo de STL quando a revisão permitir. Confirme a unidade antes de continuar.

Ctrl+Z também desfaz uma alteração nos campos numéricos do editor. **Gerar prévia** tenta mostrar uma peça verificável: se o motor produzir faces degeneradas, testa pequenas variações de afastamento até 0,5 mm e mostra o valor final aplicado. Quando a checagem de gengiva encontra contato, a prévia fica vermelha e o STL permanece bloqueado. A seção **Revisão** explica o próximo ajuste. Para o erro de inclinações opostas, o botão **Corrigir orientação automaticamente** alinha os parafusos consecutivos incompatíveis, preserva altura e posição, registra a alteração no histórico e tenta gerar a prévia novamente; as opções de ajuste manual e revisão do percurso continuam disponíveis.

Na aba **Pinos**, selecione um ponto e use **Adicionar Fixador do mini pilar** para acrescentar uma peça em forma de copo, com interior aberto, fundo fechado e bordas arredondadas. Altura e diâmetros externos da base/borda são editáveis; parede e fundo são gerados com espessura arredondada. A transição do assento se alarga e o copo fica embutido 0,8 mm, formando uma única malha contínua com a estrutura. O Fixador do mini pilar acompanha posição e rotação do pino. O furo atravessa a estrutura de base e termina antes do fundo. Os valores iniciais são paramétricos e precisam ser confirmados com o sistema do fabricante antes de qualquer fabricação.

“Exemplo em U” cria nove posições ilustrativas sobre a gengiva do modelo demonstrativo, quatro delas com apoios elevados. Não reproduz as dimensões nem o encaixe da peça fotografada. Os valores iniciais não constituem parâmetros clínicos.

## Geometria

Manifold 3.5.4 em Web Worker une trechos sólidos ao longo de uma curva e recorta os furos. Uma malha conectada é exigida. Alterar o percurso ou parâmetros invalida a malha anterior e impede exportação desatualizada. A escala da anatomia GLB é restaurada a partir do manifesto BodyParts3D (fator original 0,025).

STL não codifica unidades: as coordenadas exportadas seguem a convenção mm. O STL contém a estrutura no referencial local da arcada; a abertura visual da boca não altera o arquivo.

A discretização adaptativa subdivide a curva conforme amostras intermediárias, comprimento máximo de 2 mm e variação de orientação. As transições usam seções circulares e âncoras com raio controlado para reduzir degraus e saliências. O alvo de 0,005–0,05 mm refere-se à flecha dos polígonos circulares e ao desvio amostrado da curva. Não é um limite comprovado do erro global da superfície. Malhas são verificadas quanto a coordenadas finitas, arestas fechadas/orientadas, faces degeneradas, volume positivo e componente único.

O botão **Relatório geométrico** baixa um JSON com parâmetros, dimensões, resultados e limitações. Exporte primeiro o STL para incluir no relatório o SHA-256 e tamanho do arquivo correspondente. Impressora, material e tolerância exigida permanecem nulos até serem informados e validados. Cálculos podem ser cancelados e têm limite de 90 segundos.
O deslocamento da estrutura é aplicado ao STL e registrado no relatório em `placementMm`; a checagem amostral de contato é refeita após cada ajuste. O STL fica bloqueado enquanto a posição está sendo verificada ou quando um contato é encontrado. Ctrl+Z/Refazer também inclui o deslocamento.

Ainda não há ajuste automático ao osso, detecção integral de colisão, estudo de resistência, validação de tolerâncias ou aprovação de fabricação/uso clínico. A interpolação entre pontos pode atravessar a anatomia. Um STL único não contém informação suficiente para articular as duas arcadas.

A visualização agora oferece transparência da anatomia, nomes FDI dos dentes (11–47) e controles independentes para nomes dos dentes, geometria dos parafusos e números dos parafusos. Ao importar um STL, o material usa dupla face e o editor calcula os eixos principais do arquivo: o eixo mais fino vira a normal da vista **Superior**, evitando que uma arcada salva no plano XY apareça de lado ou desapareça por causa das normais. A estrutura usa amostras da superfície do STL para acompanhar suas variações e registra no relatório quantas amostras foram usadas. Antes de liberar a exportação, o worker estima a folga assinada entre os vértices da estrutura e a superfície de referência e tenta um afastamento seguro automaticamente. Quando a estimativa continua abaixo de 0,1 mm, a prévia permanece visível em vermelho para permitir o ajuste, mas o STL fica bloqueado até a folga ser revista. Materiais são diferenciados para gengiva, dentes, osso e metal. O diâmetro visual do pino pode ser alterado de 1,2 a 5 mm; o padrão segue 2,4 mm. Largura, espessura, furo, afastamento, arruela e altura dos apoios continuam ajustáveis. A checagem de contato amostra a estrutura contra a superfície de referência ou triângulos da gengiva: quando detecta contato, mostra a peça em vermelho e bloqueia o STL. Amostragem sem contato detectado não comprova folga em toda a peça. Faltam reconstrução a partir de escaneamento real e verificação volumétrica integral antes de qualquer aplicação clínica.

## Verificação

`node --test build-guidance.test.mjs pin-height.test.mjs structure-placement.test.mjs plate-geometry.test.mjs precision.test.mjs ui-options.test.mjs stl-view.test.mjs surface-fit.test.mjs surface-clearance.test.mjs`: 17 testes cobrem fechamento/orientação, furos e espessura, exportação/reabertura STL, entradas inválidas, posicionamento na mandíbula articulada, estrutura curva, vistas de STL, controles de UI, projeção com arruelas na superfície e folga assinada contra o STL. Testes não constituem validação clínica ou metrológica.

## Dependências e créditos

`npm ci --prefix geometry-deps` restaura as dependências pelo package-lock. Three.js e Manifold são servidos localmente, sem CDN no runtime. Manifold: Apache-2.0. Three.js: MIT. Modelo anatômico: veja ATRIBUICAO_MODELO.md. A licença do modelo e de suas derivações continua aplicável independentemente da licença das bibliotecas.

Referência do motor: https://manifoldcad.org/docs/jsapi/documents/Using_Manifold.html

---
📌 **Conexão Cérebro:** [[000_Hub_Protese_Club]]
