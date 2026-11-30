# ExoArc · Protese Club

Editor 3D para planejamento de estruturas protéticas com suporte a camadas STL, tomografia DICOM, marcações, pinos, revisão geométrica e integração opcional com Supabase e Cloudflare R2.

> O repositório é privado: https://github.com/rickteuz/exoarc-protese-club

## Escopo e segurança clínica

Este projeto é uma ferramenta de planejamento e visualização. Ele não substitui avaliação profissional, validação metrológica, conferência do fabricante, aprovação clínica ou validação da fabricação. O sistema deve mostrar limitações e não inventar anatomia ausente nos arquivos enviados.

DICOM/STL de pacientes, identificadores, credenciais e segredos não pertencem ao GitHub. Use arquivos locais ou o armazenamento clínico configurado no ambiente; nunca commite `.env.local`, `service_role`, tokens, dumps ou dados identificáveis.

Consulte também [`SECURITY.md`](SECURITY.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) e o índice de [`docs/`](docs/README.md).

## Requisitos

- Node.js 22 ou compatível com `node:test` e ES Modules.
- npm.
- Navegador moderno com WebGL.
- Credenciais do projeto ExoHG somente quando o portal ou a persistência forem necessários.

## Instalação local

```powershell
git clone https://github.com/rickteuz/exoarc-protese-club.git
cd exoarc-protese-club
npm run setup
Copy-Item .env.example .env.local
```

Preencha `.env.local` localmente:

```dotenv
VITE_SUPABASE_URL=https://seu-projeto.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
VITE_EXO_R2_API_URL=https://seu-worker-r2.exemplo.workers.dev
```

Use somente a chave publishable no navegador. Chaves administrativas ficam em Edge Functions, Workers ou secrets do ambiente de deploy.

## Desenvolvimento

```powershell
# Editor 3D e portal local
npm run build:portal
npm run serve:local
```

Abra:

- Editor: http://127.0.0.1:4175/
- Central da clínica: http://127.0.0.1:4175/portal.html

Não abra os HTMLs com `file://`. Para o portal, adicione as URLs locais e de produção em **Supabase → Auth → URL Configuration → Redirect URLs**.

### Comandos disponíveis

| Comando | Uso |
| --- | --- |
| `npm run setup` | Instala dependências da aplicação e de `geometry-deps/`. |
| `npm test` | Executa os testes automatizados do editor. |
| `npm run build:portal` | Gera bundles e configurações locais a partir de `.env.local`. |
| `npm run build` | Gera o portal e o worker de operações. |
| `npm run serve:local` | Serve o editor e o portal em `127.0.0.1:4175`. |
| `npm run serve:dicom` | Abre o harness isolado de validação DICOM em `127.0.0.1:4183`. |
| `npm run build:operations` | Compila o worker da central de operações. |
| `npm run serve:operations` | Executa a central de operações local. |
| `npm run check:operations-db` | Verifica migrations e permissões do banco isolado. |
| `npm audit --audit-level=high` | Verifica vulnerabilidades conhecidas. |

Os bundles `portal.bundle.js`, `editor-case.bundle.js` e arquivos `*-config.generated.js` são gerados localmente e ignorados pelo Git.

## Testes e CI

```powershell
npm test
npm audit --audit-level=high
git diff --check
```

O GitHub Actions executa `npm ci` e `npm test` em cada push para `main` e pull request. Testes demonstram contratos e regressões do código; não constituem validação clínica, metrológica ou de fabricação.

## Organização do projeto

```text
.
├── index.html                 # entrada do editor 3D
├── portal.html                # login e central da clínica
├── app.js                    # orquestração da experiência 3D
├── dicom-*.mjs/js             # volume, cortes, renderização e registro DICOM
├── *-routing/placement/...    # domínio geométrico e posicionamento
├── *-*.test.mjs               # testes próximos aos módulos testados
├── assets/                    # logo oficial, modelos e referências carregadas pelo produto
├── cloudflare/                # Workers e API R2
├── supabase/                  # Edge Functions e migrations
├── scripts/                   # build, servidores locais e diagnósticos
└── docs/                      # arquitetura, contribuição e referências de revisão
```

A arquitetura detalhada está em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). As capturas e prompts de exploração visual foram retirados da raiz e estão em [`docs/reference/`](docs/reference/README.md); não são carregados em runtime.

Para operar e alterar o sistema, siga os runbooks [`docs/OPERATIONS.md`](docs/OPERATIONS.md), [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md), [`docs/DATA-MODEL.md`](docs/DATA-MODEL.md) e [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md). Eles explicam os comandos, entradas, módulos, integrações, limites e diagnósticos sem substituir o código ou as migrations como fonte de verdade.

## Fluxo do editor

1. Carregue a anatomia demonstrativa ou importe os STL da mesma arcada.
2. Confirme a unidade do STL e identifique as camadas anatômicas disponíveis.
3. Abra o DICOM, confira cortes axial/coronal/sagital e use marcações somente quando a referência estiver visível.
4. Selecione pontos, configure pinos, largura, espessura, furos, arruelas e apoios.
5. Gere ou atualize a prévia; revise folga, contato, orientação e o relatório geométrico.
6. Exporte somente depois da revisão profissional. O STL de estudo não inclui anatomia nem pinos auxiliares.

O motor sinaliza contatos e limitações, mas uma amostragem sem contato detectado não comprova folga em toda a peça. Ainda não há aprovação automática de fabricação, resistência ou tolerância clínica.

## Banco e migrations

Migrations novas devem ser adicionadas em `supabase/migrations/` com timestamp e nunca reescrever migrations já aplicadas. Dados clínicos ficam sujeitos a RLS, MFA, billing e retenção configurados no Supabase/R2.

## Contribuição

Leia [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md). Antes de abrir um pull request:

```powershell
git diff --check
npm test
npm audit --audit-level=high
```

Commits devem ser curtos e convencionais (`feat:`, `fix:`, `test:`, `docs:`, `refactor:` ou `chore:`). Não faça force-push em `main`.

## Créditos e licença

As bibliotecas mantêm suas próprias licenças. O modelo anatômico e suas derivações seguem a atribuição descrita em [`ATRIBUICAO_MODELO.md`](ATRIBUICAO_MODELO.md). Consulte [`PRODUCT.md`](PRODUCT.md) e [`DESIGN.md`](DESIGN.md) para contexto do produto e da interface.
