# Guia de desenvolvimento por módulo

Este documento é o mapa para quem precisa alterar o sistema sem quebrar os contratos existentes. Comece por [`ARCHITECTURE.md`](ARCHITECTURE.md) e localize o teste do módulo antes de editar.

## Editor 3D

| Necessidade | Arquivos principais | Verificação |
| --- | --- | --- |
| Orquestração da tela | `app.js`, `index.html`, `styles.css` | `npm test` + revisão manual no servidor local |
| STL, camadas e navegação | `stl-view.mjs`, `viewport-navigation.mjs`, `sidebar-icons.mjs` | `stl-view.test.mjs`, `viewport-navigation.test.mjs`, `ui-options.test.mjs` |
| Placa, curva e encaixe | `plate-geometry.mjs`, `curve-routing.mjs`, `structure-placement.mjs` | `plate-geometry.test.mjs`, `curve-routing.test.mjs`, `structure-placement.test.mjs` |
| Superfície, folga, contato e revisão Fase 3 | `surface-projector.mjs`, `surface-clearance.mjs`, `surface-registration.mjs`, `phase3-validation.mjs` | testes `surface-*`, `phase3-validation.test.mjs` e `precision.test.mjs` |
| Exportação e rastreabilidade Fase 4 | `phase4-export.mjs`, `app.js` | `phase4-export.test.mjs` + regressão completa |
| Porta de qualidade digital Fase 5 | `phase5-quality.mjs`, `app.js` | `phase5-quality.test.mjs` + regressão completa |
| Verificação independente do STL Fase 6 | `phase6-export-verification.mjs`, `phase4-export.mjs`, `app.js` | `phase6-export-verification.test.mjs` + regressão completa |
| Rastreabilidade reprodutível Fase 7 | `phase7-reproducibility.mjs`, `app.js`, `phase4-export.mjs` | `phase7-reproducibility.test.mjs` + regressão completa |
| Medição digital de espessura gengival | `gingiva-thickness.mjs`, `dicom-view.mjs`, `app.js`, `phase4-export.mjs` | `gingiva-thickness.test.mjs` + regressão completa |
| Pinos, arruelas e parafusos | `pin-positioning.mjs`, `pin-height.mjs`, `screw-model.mjs` | `pin-height.test.mjs`, `screw-model.test.mjs`, `washer-and-flush.test.mjs` |
| Apoio cilíndrico sob parafusos | `bone-support.mjs`, `plate-geometry.mjs`, `app.js` | `bone-support.test.mjs`, `plate-geometry.test.mjs`, regressão completa |
| Mini pilares na anatomia e percurso da barra | `app.js` (marcação e visualização do pilar e copo), `mini-pillar-route.mjs` (ordenação entre parafusos), `plate-geometry.mjs` (curva e união dos encaixes), `plate-worker.js` | `mini-pillar-route.test.mjs`, `plate-geometry.test.mjs`, `surface-fit.test.mjs`; revisão visual exige sessão autenticada |
| Exclusão e numeração de componentes | `app.js` (seleção, remoção, prévia e histórico), `component-numbering.mjs` (numeração e referências de curvas) | `component-numbering.test.mjs` + regressão completa |
| Histórico e seleção | `workbench-history.mjs`, `viewport-navigation.mjs` | `workbench-history.test.mjs`, `viewport-navigation.test.mjs` |

Preserve as unidades em milímetros, as transformações no mesmo sistema de coordenadas e o aviso de revisão profissional. Não ajuste dimensões de STL ou anatomia para “melhorar” uma imagem sem uma regra explícita do arquivo ou do fluxo de planejamento.

Mini pilares novos entram em `structureInput().miniPillars` com posição e normal no referencial local da arcada, sem depender de uma barra prévia. `mini-pillar-route.mjs` insere cada ponto no trecho mais próximo entre dois parafusos, sem mudar a ordem dos parafusos. O motor gera a barra por esse percurso, devolve `miniPillarSeats` e mantém `screwSeats` apenas para os parafusos. O corpo cônico do mini pilar é uma peça visual separada; a malha STL da estrutura contém o copo de encaixe, não o corpo do pilar. Posições antigas definidas por `t` continuam aceitas para compatibilidade. A exportação fica indisponível quando o estado salvo diverge da malha gerada. As medidas paramétricas são provisórias; o contrato de 5 mm como circunferência e furo de 2,5 mm continua dimensionalmente inconsistente e requer conferência técnica antes de fabricação.

Ao excluir um componente, a numeração é compactada pela ordem anterior dos identificadores, sem reordenar o percurso geométrico. As referências de curvatura dos trechos ainda existentes são remapeadas; ajustes dos trechos que incluíam o parafuso excluído são descartados. O alívio local é zerado porque o índice do trecho pode mudar. A exclusão de mini pilar invalida a prévia; a exclusão de parafuso recalcula a prévia quando ainda há pontos suficientes na arcada ativa. `stateSnapshot()` e o histórico registram os novos números.

## DICOM

| Necessidade | Arquivos principais | Verificação |
| --- | --- | --- |
| Leitura e volume | `dicom-volume.mjs`, `dicom-worker.js` | `dicom-volume.test.mjs` |
| Renderização e cortes | `dicom-render.mjs`, `dicom-reslice.mjs`, `dicom-view.mjs`, `dicom-view.css` | `dicom-render.test.mjs`, `dicom-reslice.test.mjs` |
| Registro STL/DICOM | `dicom-registration.mjs`, `dicom-auto-registration.mjs`, `dicom-layer-coordinate.mjs` | `dicom-registration.test.mjs`, `dicom-auto-registration.test.mjs`, `dicom-layer-coordinate.test.mjs` |
| Marcações e SEG | `dicom-markings.mjs`, `dicom-seg.mjs`, `dicom-workbench.mjs` | `dicom-markings.test.mjs`, `dicom-seg.test.mjs`, `dicom-workbench` tests |
| Diagnóstico | `scan-analysis.mjs`, `distance-map.mjs`, `ruler.mjs` | respectivos `*.test.mjs` |

O sistema só pode mostrar segmentação, canal, nervo ou marcação quando isso estiver presente no DICOM/SEG ou quando o profissional tiver traçado manualmente. Não inferir estrutura ausente do exame.

## Portal e autenticação

- `portal-app.js` contém as vistas e ações da central da clínica.
- `portal.html`, `portal.css` e `theme.js` definem shell, estilos e tema.
- `editor-case.js` abre um caso a partir do paciente, lê os metadados no Supabase e transfere arquivos por R2.
- `supabase/functions/_shared/billing.ts` concentra autenticação de clínica, CORS e chamadas Stripe.

Use somente a chave publishable no navegador. Qualquer ação que exija `service_role`, Stripe secret ou segredo R2 deve ficar em Edge Function/Worker.

## Supabase e cobrança

1. Leia a migration mais recente antes de alterar uma tabela.
2. Adicione uma migration com timestamp; não reescreva arquivo aplicado.
3. Toda tabela clínica precisa de RLS e políticas de proprietário/equipe explicitamente testadas.
4. Atualizações que alteram acesso devem cobrir `USING` e `WITH CHECK`.
5. Webhooks Stripe precisam de verificação de assinatura e idempotência.
6. Regras administrativas devem passar por `exo_ops_dispatch`/`exo-ops-bridge`, com motivo e auditoria.

As Edge Functions são: checkout de assinatura/On Demand, portal de cobrança, ponte de Operações, webhook Stripe e sincronização de adicionais. O diretório `supabase/functions/_shared` contém contratos comuns; alterá-lo exige executar testes de billing e segurança.

## Cloudflare R2 e Workers

- `cloudflare/r2-case-api/index.js`: autorização do caso, multipart, objetos, reservas de bytes e retenção.
- `cloudflare/r2-case-api/cloudflare.config.ts`: bindings e origens permitidas.
- `cloudflare/operations/`: Access, sessão, roteamento, API administrativa, Stripe e console.

Valide sempre: origem CORS, autorização Supabase, caminho UUID do objeto, limite por parte de 16 MiB, reserva/complete/abort e expiração de retenção. Nunca coloque segredo em `cloudflare.config.ts` ou em bundle.

## Scripts e artefatos

- `scripts/build-portal.mjs` gera `portal-config.generated.js`, `editor-config.generated.js` e bundles ignorados.
- `scripts/build-operations.mjs` gera o bundle do Worker.
- `scripts/serve-*.mjs` são servidores de desenvolvimento e diagnóstico, não servidores de produção.
- `scripts/check-operations-db.mjs` roda as migrations em PGlite isolado quando `EXO_PGLITE_MODULE` está configurado.

Arquivos gerados não devem ser editados manualmente nem commitados. Se o build gerar um arquivo ignorado, confira `.gitignore` antes de removê-lo.

## Como adicionar uma funcionalidade

1. Registre a decisão e o contrato em `docs/` se o comportamento atravessar módulos.
2. Adicione ou atualize um teste de unidade/regressão antes da implementação.
3. Implemente no módulo de domínio, depois conecte a UI/infraestrutura.
4. Atualize mensagens de limitação clínica e de revisão profissional.
5. Rode a suíte completa, build, auditoria de dependências e `git diff --check`.
6. Atualize este mapa e o README se novos comandos, entradas ou secrets surgirem.
