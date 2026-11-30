# Prótese Club · editor 3D

<!-- impeccable:product-schema 1 -->

## Platform

Web, executado no navegador.

## Users

Dentistas que posicionam pinos e planejam uma estrutura 3D a partir de uma anatomia demonstrativa ou de um STL importado.

## Product Purpose

Permitir explorar a arcada, posicionar pinos, ajustar dimensões da estrutura, inspecionar uma prévia e exportar um STL de estudo para impressão 3D.

## Operating Context

O usuário trabalha com medidas em milímetros, precisa reconhecer a arcada selecionada, entender falhas de geração e localizar rapidamente os controles de largura, espessura e posição.

## Capabilities and Constraints

- A prévia 3D usa Three.js e um gerador de malha em Web Worker.
- A posição da estrutura e dos pinos pode ser editada; desfazer/refazer está disponível.
- A estrutura exportada é um STL de estudo. O encaixe, a precisão da impressão e o uso clínico não estão validados.
- Impressora, material e tolerância dimensional exigida ainda não foram informados.

## Central clínica

- Portal com cadastro e busca de pacientes, prontuário clínico, retornos, anexos privados e histórico de casos.
- Cadastro do paciente inclui nome de preferência, sexo registrado, nascimento e contatos; histórico de saúde fica no prontuário.
- Agenda semanal para consultas e procedimentos com estados de agendamento.
- Perfil da clínica com CNPJ, CRO/UF, contatos e endereço; preferências para início da semana, duração e tipo padrão dos agendamentos. O tema visual é uma preferência local do navegador.
- Produção protética acompanhada por etapa, prazo, tipo de trabalho, elementos FDI, implante/conexão, material, cor, componentes, revisão e aprovação.
- O acesso permanece restrito ao proprietário da clínica. Colaboração entre clínicas/laboratórios, cobrança por plano, notificações e integração do editor com casos ainda exigem projeto próprio.
- O editor não oferece salvar ou abrir projetos `.r3d`; os STL importados permanecem na sessão e a saída é exportada como STL.
- A central organiza o trabalho; não valida indicação, ajuste, fabricação, precisão clínica ou conformidade regulatória.

---
📌 **Conexão Cérebro:** [[000_Hub_Protese_Club]]
