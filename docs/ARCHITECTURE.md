# Arquitetura do ExoArc

## Visão geral

O ExoArc é uma aplicação web estática, com um editor 3D no navegador e integrações opcionais com Supabase e Cloudflare R2. O código foi mantido sem um bundler obrigatório para o editor principal: o HTML carrega os módulos ES diretamente e o import map fornece Three.js localmente.

## Entradas da aplicação

| Entrada | Responsabilidade | Como executar |
| --- | --- | --- |
| `index.html` | Editor 3D, anatomia, STL, DICOM, pinos e planejamento | `npm run serve:local` |
| `portal.html` | Login e central da clínica | `npm run build:portal` + `npm run serve:local` |
| `mesh-review.html` | Revisão local de malhas e diagnósticos | servidor local |
| `cloudflare/operations/entry.mjs` | Worker da central de operações | `npm run build:operations` |

## Camadas de código

- **Interface:** `index.html`, `styles.css`, `dicom-view.css`, `portal.html` e `portal.css`.
- **Orquestração do editor:** `app.js`, `dicom-view.mjs`, `dicom-workbench.mjs` e `editor-case.js`.
- **Domínio geométrico:** `plate-geometry.mjs`, `surface-projector.mjs`, `surface-clearance.mjs`, `gingiva-thickness.mjs`, `phase3-validation.mjs`, `phase4-export.mjs`, `phase5-quality.mjs`, `phase6-export-verification.mjs`, `phase7-reproducibility.mjs`, `structure-placement.mjs`, `curve-routing.mjs`, `screw-model.mjs` e módulos de pinos.
- **DICOM:** `dicom-volume.mjs`, `dicom-render.mjs`, `dicom-reslice.mjs`, `dicom-registration.mjs`, `dicom-seg.mjs` e `dicom-worker.js`.
- **Persistência e operações:** `supabase/`, `cloudflare/` e `scripts/`.
- **Testes:** arquivos `*.test.mjs` ficam ao lado do módulo testado para tornar a relação contrato–implementação explícita.

## Arquivos gerados e dependências locais

`portal.bundle.js`, `editor-case.bundle.js`, `portal-config.generated.js`, `editor-config.generated.js`, `node_modules/`, `geometry-deps/node_modules/`, `cloudflare/operations/.build/` e `supabase/.temp/` são artefatos locais. Eles são criados pelos scripts de build ou instalação e permanecem no `.gitignore`.

## Dados clínicos

Arquivos DICOM/STL de pacientes não fazem parte do repositório. O editor pode trabalhar com arquivos locais e a persistência clínica usa as políticas do Supabase/R2 configuradas no ambiente. Nunca copie `.env.local`, chaves privadas ou dados identificáveis para este repositório.

## Regra de mudança

Antes de alterar um módulo, localize seus testes correspondentes, execute a suíte atual, faça a alteração mínima e rode novamente `npm test`. Mudanças de schema devem ser novas migrations; não reescreva migrations já aplicadas.
