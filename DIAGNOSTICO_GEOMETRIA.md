# Diagnóstico geométrico — caso de estudo

O caso de teste automatizado usa `healthreport_upper.stl` local, sem copiar o arquivo para o projeto. Execute em PowerShell com `$env:TEST_STL='C:\Users\mhenr\Downloads\healthreport_upper.stl'; node --test real-scan-regression.test.mjs`. Os três pinos são escolhidos automaticamente a partir de coordenadas de consulta fixas; são artificiais e não são um planejamento clínico.

## Observações do caso

- A malha gerada é fechada e conectada, e o método atual de interseção não encontrou cruzamento nessa configuração. Isso não prova ausência de todas as interseções.
- As posições dos pinos são aproximadamente (20; 20; 10,762), (15; 8; 13,089) e (8; -5; 13,893) mm.
- A auditoria encontrou 196 arestas com diferença de normais de pelo menos 60 graus e comprimento de pelo menos 0,15 mm; as candidatas ficaram perto dos pinos: 48, 69 e 79, respectivamente. São indicadores de revisão; não há prova de que todas correspondam a quinas físicas.
- Auditoria por etapa: barra 11 candidatas, assentos originais zero, união antes dos furos 83 e resultado final 196. O alívio de dois assentos introduziu candidatas e triângulos degenerados que passaram pela rotina de reparo numérico. A contagem depende de tesselação e não é uma medição de raio ou risco de corte.
- Reduzir a tolerância solicitada de tesselação de 0,02 para 0,005 mm alterou o número de candidatas de 196 para 210; a mudança não provou melhoria.
- Uma suavização irrestrita experimental aumentou as candidatas para 347 e deslocou pontos da peça em até 0,088 mm na amostragem. Ela não foi incorporada ao gerador. Outra experiência de alívio local não melhorou a contagem final e também foi descartada.
- No trecho depois do pino 2, a distância amostrada da face superior à superfície de referência variou de aproximadamente 1,609 a 1,667 mm ao longo das posições observadas. Essa amostra não é folga da face inferior e não determina a causa da ondulação na imagem do usuário.
- Ao inclinar o pino central em -20 graus no caso artificial, o detector atual encontrou uma interseção; a geração retorna essa indicação, e a configuração é mantida como caso de regressão. O detector é limitado e um resultado negativo não certifica ausência de contato.

## Situação

O comportamento de troca silenciosa para uma construção genérica ao falhar a superfície adaptada foi removido; o caso falha com mensagem. Foi adicionada rejeição para pinos a mais de 12 mm da referência triangular quando não há projeção direcional nesse alcance. Esse limite reproduz o alcance de busca preexistente, não constitui margem clínica nem garante cobertura mais próxima.

A ondulação na configuração real do usuário continua sem reprodução confirmada; o raio de borda, a espessura mínima em toda a peça e o encaixe físico não foram validados. A verificação independente de interseção, a geração de uniões suaves e uma auditoria de curvatura com critérios do fabricante ainda são necessárias. Não usar os resultados como validação para fabricação ou paciente.

## Comparação com o planejamento salvo no navegador

O relatório do planejamento aberto foi salvo em Downloads, sem copiar dados do paciente ao projeto. No teste opcional `actual-case-regression.test.mjs`, com STL e relatório fornecidos por variáveis de ambiente, o mesmo conjunto de pinos foi gerado com a curva anterior e com a curva de Bézier com influência limitada. Em uma amostra na saída do pino central, o desvio em relação à linha extrapolada entre duas amostras mais distantes diminuiu de aproximadamente 0,551 mm para 0,356 mm. Essa é uma métrica localizada de comparação, não distância gengival, raio de curvatura ou verificação integral da estrutura.

O detector de arestas reportou 190 candidatas na curva anterior e 187 com a nova curva nessa configuração. Ambas as contagens exigem investigação; os critérios são heurísticos e não validam segurança ou acabamento físico. Nenhuma interseção foi detectada pelo método atual nas duas versões, sem comprovação de ausência de interseção em toda a malha. Os testes de inclinação, casos sintéticos e malhas com coordenadas deslocadas continuam necessários.

O novo código reinicia o worker a cada geração e acrescenta uma revisão única à importação do motor. Uma página aberta com a versão anterior não adquire automaticamente essa lógica: é necessário abrir a versão nova. O planejamento antigo permanece na aba anterior, e o relatório foi salvo localmente; não recarregar essa aba sem preservar seus dados.

---
📌 **Conexão Cérebro:** [[000_Hub_Protese_Club]]
