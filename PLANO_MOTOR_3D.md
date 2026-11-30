# Plano do motor 3D para estruturas personalizadas

## Objetivo e premissas

Reconstruir o motor de importação, projeção, geração e verificação da peça, preservando os menus e as cores. O fluxo previsto é: dentista planeja e revisa, exporta STL e encaminha ao fabricante. A peça deve chegar pronta para encaixe; a arquitetura deve permitir ajustes futuros. A referência visível sobre a gengiva e os tipos de conexão por parafuso e por ímã são premissas a confirmar com o responsável clínico e o fabricante.

O protótipo apresenta largura inicial de 4 mm, espessura de 1,5 mm e parafuso de 2,4 × 12 mm. São valores iniciais do programa, não especificações clínicas validadas. Obter especificações das conexões magnéticas, material, processo, furos, tolerâncias, acabamento e limites mínimos antes de empregá-los como requisitos de fabricação.

## Metas de precisão

- Preservar a malha de entrada original. Distinguir tolerância numérica, erro de aproximação da peça, qualidade do exame e exatidão física.
- Adotar 0,01 mm como meta mensurável para operações digitais especificamente identificadas, incluindo tesselação, sujeita a testes independentes e a limites de desempenho. Não interpretar a meta como garantia do exame, da peça fabricada ou do encaixe no paciente.
- Registrar referências de unidade, transformações, parâmetros, versão do motor e incertezas. STL não armazena unidades; exigir confirmação.

## Arquitetura proposta

1. **Importação:** inspecionar coordenadas finitas, triângulos degenerados, componentes, buracos, autointerseções e normais; preservar o original e apresentar reparos, sem modificações ocultas. Não presumir que malha aberta defina interior e exterior.
2. **Mapa da anatomia:** construir índice espacial dos triângulos originais e consultas de ponto-triângulo e triângulo-triângulo. Amostragem ou grade local adaptativa ajuda na análise, mas não recupera detalhes não capturados e não constitui prova integral por si só. Registrar zonas desconhecidas.
3. **Dados e camadas:** manter separados modelo anatômico, tomografia, transformações, referências de apoio, pinos, arruelas e estrutura. Quando houver DICOM, respeitar orientação, posição e espaçamento; alinhar STL e exame com indicadores locais e globais e rejeitar registro não confiável. Um STL de gengiva não identifica osso ou nervos.
4. **Geometria:** definir pinos e conectores independentes; gerar trajeto suave e seções com transições contínuas, inclusive arruela-barra. Ajustar localmente a face interna ao relevo, sem elevar toda a peça. Gerar a face externa e bordas com arredondamento controlado, preservando espessura, furos e dimensões. Restrições impossíveis devem produzir diagnóstico localizado, não correção silenciosa.
5. **Edição:** permitir seleção de trecho diretamente na estrutura 3D e ajustes locais finos sem mover furos; preservar pinos, histórico, estado e arquivo importado. Prévia responsiva pode ser aproximada, mas o resultado final deve passar por verificação completa e ser identificado pela versão correta.
6. **Validação independente:** calcular contato, folga e interseção com método e qualidade explicitados; verificar conexidade, fechamento, autointerseção, furos, dimensões, espessura e irregularidades. Cor, mensagens e exportação devem vir do mesmo resultado e distinguir contato previsto, afastamento, interseção e incerteza. Sem classificação dentro/fora confiável, informar limitação.
7. **Exportação:** conferir a malha exportada, registrar hash e parâmetros e gerar relatório coerente. Distinguir verificação digital de validação clínica e de fabricação; não rotular a peça como clinicamente validada sem evidência.

## Pesquisa e implementação de arredondamento

- Testar primeiro a biblioteca Manifold já integrada: suas operações de suavização e refinamento são candidatas, não garantia de união suave ou segurança. https://github.com/elalish/manifold/wiki/Manifold-Library
- Avaliar CGAL como verificador independente de malha e autointerseção; examinar portabilidade, licenças e integração antes de escolher. https://doc.cgal.org/5.1.2/Polygon_mesh_processing/index.html
- Considerar OpenVDB para alívios e uniões difíceis somente se testes justificarem custo e alterações de geometria. https://www.openvdb.org/documentation/doxygen/LevelSetFilter_8h_source.html
- Definir com fabricante e equipe clínica um raio de borda e critérios de acabamento; não inventar valor. Verificar superfícies resultantes e peça física. Normais visuais suaves não são arredondamento geométrico.

## Sequência e critérios de aceite

1. **Reprodução:** preservar estado do caso real, registrar parâmetros, pinos e versão; capturar geometria antes/depois de cada etapa. Reproduzir a ondulação perto do pino 2 e medir onde surge. Teste deve falhar com o defeito original.
2. **Dados:** validar importação com STL real e malhas sintéticas fechadas, abertas, defeituosas e escalas distintas; comprovar consultas contra referência independente. Nenhuma malha incompleta pode gerar certeza de interior/exterior sem justificativa.
3. **Novo gerador:** testar trajetos retos, curvas fechadas, protuberâncias, transições e arruelas inclinadas. Medir desvio geométrico, distância, espessura, alinhamento e curvatura; comparar antes/depois. Não trocar a construção silenciosamente.
4. **Edição e estado:** testar seleção direta de dois pontos, influência local, desfazer/refazer, atualização sem perder STL e persistência após recarga; impedir exportar prévia desatualizada.
5. **Verificador:** comparar resultados com um método independente em geometrias com distâncias e interseções conhecidas, inclusive casos próximos ao limite, malhas abertas e interseções entre faces sem vértices internos. Exigir que avisos e cores coincidam.
6. **Desempenho:** medir memória, tempo de importação, interação e geração em modelos representativos; cancelar e substituir cálculos antigos com segurança. Definir limites junto aos usuários após medição.
7. **Validação externa:** conjunto representativo de casos, referência metrológica, revisão clínica e de engenharia, fabricação e avaliação de encaixe/acabamento. Definir critérios e responsabilidades antecipadamente. Avaliar enquadramento regulatório conforme finalidade pretendida.

## Primeiro teste prático

Usar `healthreport_upper.stl` localmente, sem enviá-lo a terceiros. Primeiro executar a análise existente e os testes de geometria como linha de base. Depois registrar as posições e orientações reais dos pinos do caso da ondulação e gerar a peça com o motor atual; medir o desvio na transição, a distância à superfície e a espessura antes de comparar uma alteração. A análise do STL ou testes sintéticos isolados não demonstram que a ondulação foi corrigida. Não sobrescrever o planejamento aberto.

## Fontes

- DICOM: posição, orientação e espaçamento: https://dicom.nema.org/medical/DICOM/2021b/output/chtml/part03/sect_C.7.6.2.html
- Erro no registro de tomografia e escaneamento: https://pmc.ncbi.nlm.nih.gov/articles/PMC5599947/
- FDA, dispositivos personalizados fabricados aditivamente: https://www.fda.gov/files/medical%20devices/published/Technical-Considerations-for-Additive-Manufactured-Medical-Devices---Guidance-for-Industry-and-Food-and-Drug-Administration-Staff.pdf
- Anvisa, software como dispositivo médico: https://www.gov.br/anvisa/pt-br/centraisdeconteudo/publicacoes/produtos-para-a-saude/manuais/software-como-dispositivo-medico-perguntas-e-respostas

---
📌 **Conexão Cérebro:** [[000_Hub_Protese_Club]]
