# Guia de desenvolvimento por módulo

Este documento é o mapa para quem precisa alterar o sistema sem quebrar os contratos existentes. Comece por [`ARCHITECTURE.md`](ARCHITECTURE.md) e localize o teste do módulo antes de editar.

## Editor 3D

| Necessidade | Arquivos principais | Verificação |
| --- | --- | --- |
| Orquestração da tela | `app.js`, `index.html`, `styles.css` | `npm test` + revisão manual no servidor local |
| STL, camadas e navegação | `stl-view.mjs`, `viewport-navigation.mjs`, `sidebar-icons.mjs` | `stl-view.test.mjs`, `viewport-navigation.test.mjs`, `ui-options.test.mjs` |
| Placa, curva e encaixe | `plate-geometry.mjs`, `curve-routing.mjs`, `structure-placement.mjs` | `plate-geometry.test.mjs`, `curve-routing.test.mjs`, `structure-placement.test.mjs` |
| Superfície, folga e contato | `surface-projector.mjs`, `surface-clearance.mjs`, `surface-registration.mjs` | testes `surface-*` e `precision.test.mjs` |
| Pinos, arruelas e parafusos | `pin-positioning.mjs`, `pin-height.mjs`, `screw-model.mjs` | `pin-height.test.mjs`, `screw-model.test.mjs`, `washer-and-flush.test.mjs` |
| Histórico e seleção | `workbench-history.mjs`, `viewport-navigation.mjs` | `workbench-history.test.mjs`, `viewport-navigation.test.mjs` |

Preserve as unidades em milímetros, as transformações no mesmo sistema de coordenadas e o aviso de revisão profissional. Não ajuste dimensões de STL ou anatomia para “melhorar” uma imagem sem uma regra explícita do arquivo ou do fluxo de planejamento.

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
