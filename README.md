# ExoArc · Protese Club

Editor 3D para planejamento de estruturas protéticas com suporte a camadas STL, tomografia DICOM, marcações, pinos, revisão geométrica e integração opcional com Supabase e Cloudflare R2.

[English documentation](README.en.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT (original code)](LICENSE)

Repositório público de código aberto para desenvolvimento e avaliação **não clínica** do motor de planejamento geométrico. O código original é licenciado sob MIT; materiais de terceiros e marcas têm termos próprios em [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

[![ExoArc CI](https://github.com/rickteuz/exoarc-protese-club/actions/workflows/ci.yml/badge.svg)](https://github.com/rickteuz/exoarc-protese-club/actions/workflows/ci.yml)

## Escopo e segurança clínica

Este projeto é uma ferramenta de planejamento e visualização. Ele não substitui avaliação profissional, validação metrológica, conferência do fabricante, aprovação clínica ou validação da fabricação. O sistema deve mostrar limitações e não inventar anatomia ausente nos arquivos enviados.

DICOM/STL de pacientes, identificadores, credenciais e segredos não pertencem ao GitHub. Use arquivos locais ou o armazenamento clínico configurado no ambiente; nunca commite `.env.local`, `service_role`, tokens, dumps ou dados identificáveis.

### Espessura digital da gengiva

Quando o caso contém uma camada STL explicitamente classificada como `Gengiva` e uma segmentação óssea DICOM SEG alinhada e confirmada, o editor calcula uma estimativa da espessura entre as superfícies. A estimativa usa pontos de fronteira dos voxels do DICOM SEG e amostras da superfície STL, informa cobertura e incertezas e é incluída no relatório/manifesto de revisão. Sem esses dados reais, o resultado permanece **indisponível**; nenhuma anatomia é criada ou inferida.

Consulte também [`SECURITY.md`](SECURITY.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) e o índice de [`docs/`](docs/README.md).

Para os gates de fabricação, definições dimensionais, limites da medição gengival e separação entre STL de estudo e candidato de fabricação, consulte [`docs/CLINICAL_READINESS.md`](docs/CLINICAL_READINESS.md).

O mapa de finalidade pretendida, registros de qualidade, gestão de risco e validação está em [`docs/REGULATORY_QUALITY.md`](docs/REGULATORY_QUALITY.md).

O cartão **Análise automática** resume, sem alterar o fluxo atual, quais superfícies,
alinhamento, espessura, componentes e prévia já estão disponíveis e aponta o próximo
passo de revisão. As regras estão descritas em [`docs/AUTOMATIC_PLANNING.md`](docs/AUTOMATIC_PLANNING.md).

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

Não abra os HTMLs com `file://`. No projeto **ExoHG** (conexão HG Tech), configure em
**Supabase → Auth → URL Configuration**:

- **Site URL (produção):** `https://protese-club-exo-implant-cad.vercel.app/portal.html`
- **Redirect URL (produção):** `https://protese-club-exo-implant-cad.vercel.app/portal.html`
- **Redirect URL (desenvolvimento):** `http://127.0.0.1:4175/**`
- **Redirect URL (desenvolvimento):** `http://localhost:4175/**`

O **Site URL** é o destino padrão usado pelo Supabase quando a recuperação é
disparada diretamente no painel. Se ele apontar para `localhost`, o e-mail de
redefinição continuará chegando com um link local, mesmo com a aplicação
publicada na Vercel. Solicitações iniciadas pelo portal passam explicitamente o
endereço da página atual (`redirectTo`).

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

O GitHub Actions executa `npm run setup` (dependências da raiz e de `geometry-deps/`) e `npm test` em cada push para `main` e pull request. Testes demonstram contratos e regressões do código; não constituem validação clínica, metrológica ou de fabricação.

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
5. Antes de gerar a barra, use o ícone **Mini pilar** na barra rápida e clique na anatomia para posicionar cada peça. Cada uma recebe um rótulo **MP 1**, **MP 2** etc. no 3D e na lista.
6. Selecione o mini pilar na lista ou no 3D. **Reposicionar na anatomia** ou o ícone **Mover na arcada** permite clicar/arrastar para outro ponto da mesma arcada; **Girar mini pilar no 3D** ou o ícone **Inclinar** permite arrastar os arcos de rotação para ajustar sua inclinação. Ajuste altura e diâmetros na mesma seção. Depois de confirmar os parafusos e mini pilares, clique em **Gerar estrutura**. A barra seguirá também os pontos dos mini pilares e incorporará seus encaixes. Qualquer alteração posterior exige nova geração antes de exportar.
   Para excluir uma peça, selecione o parafuso ou mini pilar no 3D ou na lista e use **Excluir parafuso selecionado** ou **Excluir mini pilar selecionado** no painel Parafusos. Os números restantes são reorganizados imediatamente na lista e no 3D. A prévia da estrutura é atualizada ou marcada para nova geração; revise-a antes de exportar. **Desfazer** recupera a peça excluída.
7. Revise folga, contato, orientação, espessura gengival e o gate digital de fabricação. O perfil visual usa as cotas legíveis de 12,9 mm, Ø4 mm e Ø4,8 mm do desenho fornecido; não substitui o CAD do fabricante. As medidas paramétricas dos mini pilares permanecem bloqueadas para fabricação até a conferência do desenho técnico controlado e da peça física. A prévia é gerada mesmo quando um cruzamento com a gengiva é detectado, mas o cruzamento é marcado e bloqueia a exportação do candidato de fabricação.
8. Exporte somente depois da revisão profissional. **Baixar STL de estudo** mantém o fluxo exploratório. **Baixar STL para fabricação (gate digital)** só é habilitado quando os requisitos digitais passam; o arquivo continua marcado como candidato e não como aprovação clínica. O STL contém a barra e os encaixes, sem a anatomia, os parafusos ou os corpos dos mini pilares exibidos separadamente na prévia.

Na exportação, o arquivo STL é reaberto por um verificador independente que compara a contagem de triângulos, fechamento, orientação e volume com a prévia. Uma falha bloqueia o download; isso é uma verificação digital de consistência, não uma aprovação clínica ou de fabricação.

O pacote também registra a rastreabilidade reprodutível: SHA-256 dos STL/DICOM disponíveis, unidade, arcada, parâmetros e posicionamento. Arquivos que não puderem ser lidos ficam explicitamente marcados como rastreabilidade incompleta.

O motor sinaliza contatos e limitações, mas uma amostragem sem contato detectado não comprova folga em toda a peça. Ainda não há aprovação automática de fabricação, resistência ou tolerância clínica.

### Apoio cilíndrico sob o parafuso

Na seção **Apoio cilíndrico ao osso**, o editor pode criar uma manga anular sob cada parafuso. O diâmetro interno usa o furo e o diâmetro do parafuso selecionado; o anel externo acrescenta uma margem nominal. A base é amostrada em torno do eixo por projeção normal na superfície ativa e fica acima dela pela folga informada. O apoio só preenche o afastamento medido: com `Afastamento da gengiva = 0`, nenhuma extensão é inventada.

Essa geometria segue a superfície ativa do caso, que pode ser gengiva, osso ou uma referência genérica. Para uso como apoio ósseo, a camada precisa ser um STL ósseo segmentado e alinhado; o sistema não identifica isso sozinho. O relatório JSON registra `boneSupport`, cada apoio gerado e a folga nominal. O resultado é planejamento digital e deve ser revisado em corte 2D, medido no STL/DICOM e validado por profissional e pelo processo de fabricação antes de qualquer uso em paciente.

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

O código original está sob a licença [MIT](LICENSE). As bibliotecas e materiais de terceiros mantêm suas próprias licenças; veja [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). O modelo anatômico e suas derivações seguem a atribuição descrita em [`ATRIBUICAO_MODELO.md`](ATRIBUICAO_MODELO.md). Consulte [`PRODUCT.md`](PRODUCT.md) e [`DESIGN.md`](DESIGN.md) para contexto do produto e da interface.
