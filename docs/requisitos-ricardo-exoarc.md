# Requisitos e Especificações — Ricardo Von (Prótese Club / ExoArc)

> Documento vivo de levantamento técnico. Consolidado a partir dos áudios e imagens enviados pelo Ricardo. Nenhuma alteração de código deve ser feita sem validação e pesquisa técnica prévia onde indicado.

---

## Lote 1 — 05/12/2026

### 1. Mini Pilar Pré-Fabricado e "Copinho / Panelinha" na Estrutura Inferior
- **Referências:** Imagem 1 (foto real do mini pilar metálico) + Áudios 1, 2 e 5.
- **Motivação técnica:** A impressão 3D em metal produz superfície levemente porosa e não tem precisão suficiente para gerar a cabeça cônica lisa e vedada do mini pilar. Por isso, o mini pilar é **pré-fabricado** e inserido depois na estrutura (soldado ou cimentado).
- **Geometria pedida pelo Ricardo:**
  - Mini pilar cônico com **Ø 5,0 mm** (citado no áudio como "5 mm de circunferência", confirmado no desenho técnico como `Ø 5`).
  - A estrutura inferior deve gerar um **"copinho / panelinha" oco** para encaixe do mini pilar: **Ø interno 5,0 mm** (a validar folga de cimentação/solda) + **parede de 1,5 mm** (Ø externo nominal ~8,0 mm).
  - Permitir visualizar/trabalhar a canequinha **com e sem o mini pilar dentro** (Áudio 5).
- **Status atual no ExoArc:**
  - **Já contempla parcialmente:** gera copo receptor (`roundedCupProfile`) na barra inferior, exclui o corpo do mini pilar do STL final e exibe o mini pilar 3D no editor.
  - **Lacunas a ajustar:** calibrar as dimensões do copinho exatamente para o padrão Ø 5 mm + parede 1,5 mm (e desenho final do fabricante) e adicionar controle explícito de exibir/ocultar o mini pilar dentro da canequinha.

---

### 2. Preservação do Osso, Corte da Gengiva e Visualização Completa do Parafuso
- **Referência:** Áudio 3.
- **Requisitos:**
  - Manter o formato exato do osso, especialmente na **parte inferior** (região de entrada e também de **saída** do parafuso).
  - Permitir enxergar o **parafuso inteiro por igual**, sem cortes artificiais.
  - Regra clínica: *"Pode cortar a gengiva, mas o osso não."*
- **Status atual no ExoArc:**
  - **Já contempla:** STLs anatômicos originais são preservados sem distorção; osso e gengiva são camadas independentes com transparência/ocultação e corte 2D; mangas ósseas respeitam a cortical sem invadir o osso.
  - **Lacuna a verificar:** confirmar que a visualização do parafuso de ponta a ponta (entrada até saída no osso) não sofre nenhum recorte visual em modo transparência/raio-X.

---

### 3. Fluxo DICOM vs. Escaneamento, Arruelas e Ergonomia da Interface
- **Referência:** Áudio 4 + orientação do usuário ("fazer um leve aumento").
- **Requisitos:**
  - Avaliar fluxo operacional de importação/transporte: se apenas o **DICOM** resolve ou se o **escaneamento STL** continuará necessário em conjunto.
  - Garantir presença clara das **arruelas** como peça/referência na estrutura.
  - **UI / Legibilidade (backlog — aumento leve):** aumentar levemente tamanhos de fonte, ícones e aproveitamento de espaço (especialmente na configuração dos parafusos), usando ícones intuitivos e cores memoráveis para leitura confortável sem exigir esforço visual.
- **Status atual no ExoArc:**
  - **Já contempla:** arruelas concêntricas com chanfro cônico já são geradas; editor já suporta DICOM + STL alinhados e já recebeu ícones duotone nas barras laterais e topo.
  - **Lacuna (backlog):** aplicar leve aumento tipográfico/visual nos painéis e controles de parafusos.

---

### 4. Novo Módulo: Barra Protética Superior (Superestrutura Metálica sobre Mini Pilares)
- **Referências:** Imagens 2, 3 e 4 + Áudios 5, 6, 7, 8, 9 e 10.
- **Objetivo clínico/produtivo:** Permitir entregar **toda a parte metálica pronta** (estrutura inferior + barra superior), restando apenas a parte estética (dentes em resina/zircônia) para o protético/laboratório.
- **Arquitetura descrita:**
  - A estrutura inferior alterna geralmente `parafuso → canequinha (mini pilar) → parafuso → canequinha`.
  - Acima de cada mini pilar sobe um **cilindro/tubo vertical** (onde passa o parafuso protético), com **comprimentos individuais ajustáveis** para compensar o relevo da arcada e manter a **barra superior reta/nivelada**.
  - Uma **barra metálica superior** (`3,0 × 3,0 mm` a `3,5 × 3,5 mm`) interliga todos os cilindros superiores.
- **Modelos de barra (Imagem 2 — *Barras de Titânio Cobalto 10 cm, Prótese Club* + Áudios 6 e 7):**
  - **Padrão do sistema:** manter o modelo atual da estrutura inferior.
  - **Opções futuras (pesquisar funcionamento mecânico/protético antes de planejar):**
    1. **Quadrada lisa** (`3,0` a `3,5 mm`)
    2. **Anelada** (sequência de anéis vazados)
    3. **Serrilhada / Dentada** ("formato serrote", retenção superior)
    4. **Sextavada** (perfil hexagonal segmentado)
    5. **Formato anatômico / dente** (mencionado no áudio 7)
- **Desenho técnico do cilindro/tubo superior (Imagem 3 + Áudio 9):**
  - Comprimento total: `10,00 mm` (seção de colar `2,15 mm` / `2,40 mm`; corpo `7,10 mm`; profundidade interna `6,55 mm`).
  - Diâmetros externos: base/colar `Ø 5,00 mm`, corpo `Ø 4,80 mm`.
  - Canal interno (crítico): assento/entrada `Ø 4,30 mm` / `Ø 2,30 mm`, chanfro `45°`, passagem `Ø 1,50 mm` / `Ø 2,60 mm`.
- **TiBase (Imagem 4 + Áudios 9 e 10):**
  - **Produto:** TiBase Prótese Club — *"Base para adaptação e conexão de barras protocolo 3D impressas em metal e estruturas estéticas fresadas em resina foto e zircônia"* (versões **Mini Pilar** e **Straumann**; ANVISA `N82696719016`; INPI `BR 20 2026 002983 7`).
  - **Função:** "Tampinha/capinha" pré-fabricada que encaixa na cabeça cônica do mini pilar e garante vedação e adaptação mecânica exata para a barra metálica superior impressa em 3D (evitando a porosidade direta do metal impresso na interface).
- **Status atual no ExoArc:**
  - **Não contemplado ainda** (módulo novo a ser pesquisado e planejado após receber o restante dos materiais do Ricardo).

---

## Itens Pendentes / Arquivos Não Lidos
- `WhatsApp_Video_2026-12-05_at_17.20.35.mp4`: enviado como `application/octet-stream` (não decodificado automaticamente). Se tiver informações extras além dos áudios, pode reenviar ou resumir o que aparece no vídeo.

---

## Lote 2 — 05/12/2026 (Biblioteca 3D Singular Implants)
- **Referências:** 2 áudios do Ricardo + nota do usuário.
- **O que o Ricardo explicou:**
  - A peça (TiBase / componente sobre mini pilar) existe em **biblioteca 3D oficial da Singular** (*Singular Implants* — componentes para implantes).
  - Usando a geometria 3D da biblioteca da Singular (arquivos CAD/STL usados em Exocad/3Shape), o sistema consegue recortar/deixar o **alojamento (espaço negativo) exato** na barra metálica para a pecinha pré-fabricada encaixar perfeitamente, exatamente como na barra de metal de referência.
- **Implicação técnica para o planejamento futuro:**
  - Em vez de aproximar o encaixe do TiBase/Mini Pilar apenas por medidas paramétricas estimadas, devemos obter/importar a **biblioteca 3D oficial da Singular** (ou as malhas/booleanas de encaixe correspondentes, respeitando licenciamento e conferência dimensional do Ricardo) para gerar o alojamento exato na superestrutura metálica.
