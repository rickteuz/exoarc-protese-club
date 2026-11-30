---
tags: [protese-club, exo-implant-cad, supabase, auth, arquitetura]
resumo: Registra ExoHG como conexão Supabase obrigatória e a arquitetura inicial de login e gestão odontológica.
tipo: decisao-projeto
status: mvp-em-andamento
---

# Supabase — ExoHG e central do dentista

## Regra de conexão
- Regra permanente: no plugin Supabase, selecionar a conexão **HG Tech** para acessar o projeto **ExoHG / Exo Implant CAD**. O rótulo da conexão é HG Tech; ExoHG é o nome do projeto. Nunca usar HashGrowth/Wedly para este sistema.
- Antes de qualquer operação, confirmar a conexão da organização `HG Tech` e o projeto `ExoHG / Exo Implant CAD`.
- Se `HG Tech` não estiver conectado, parar antes de ler dados, chaves, criar projetos ou aplicar SQL. Não usar como substituto projetos de outra organização.
- Mateus informou que o plugin tem duas conexões: `HashGrowth` e `HG Tech`; usar `HG Tech`, nunca `HashGrowth`, para este produto.
- Em 18/11/2026, conexão explícita `HG Tech` confirmada pelo plugin Supabase. Organização `HG Tech` (`teqnjilnvrjvmtzeozls`); projeto `ExoHG` (`jzzlsvmypvdzodfuyxcp`), região `us-east-2`, status `ACTIVE_HEALTHY`, PostgreSQL 17.6.1. Não usar a outra conexão `HashGrowth` nem o projeto `Wedly`.

## Situação técnica atual
- Em 18/11/2026, removidas por migração as 30 tabelas vazias do Wedly; remoção executada sem `CASCADE`, sem dependências de FK/view.
- ExoHG configurado com `exo_profiles`, `exo_clinics`, `exo_patients`, `exo_cases` e `exo_case_assets`, todas com RLS e políticas para dentista autenticado dono da clínica. Bucket `exo-case-files` é privado; Storage limitado a caminho clínica/caso.
- `public.rls_auto_enable()` mantida como event trigger interno, mas execução revogada para `PUBLIC`, `anon` e `authenticated`; advisor de segurança sem alertas após a mudança.
- Migrações aplicadas: `remove_legacy_wedly_schema`, `initialize_exo_dentist_portal`, `restrict_legacy_rls_trigger_function`, `clinical_workflow_and_case_files`, `patient_and_prosthetic_workflow`, `production_stage_timeline` e `appointment_case_link`; cópias SQL estão em `projecao-3d-prototipo/supabase/migrations`.
- O ExoArc abre pela linha do paciente. O editor não oferece salvar/abrir arquivos `.r3d` e não sincroniza o estado do editor com o caso remoto.

## Arquitetura inicial configurada
| Área | Entidades / fluxo |
|---|---|
| Auth | Cadastro aberto, login e recuperação por e-mail/senha; tela implementada. Confirmação de e-mail depende da configuração Auth/redirect do projeto. |
| Dentista | `exo_profiles` referencia `auth.users`; sem papel de autorização em metadados editáveis. |
| Clínica | `exo_clinics` com proprietário; decisão confirmada: somente proprietário acessa na primeira versão. Planos e limites comerciais ficam para depois. |
| Pacientes | `exo_patients`: nome, nome de preferência, sexo registrado, código, nascimento, telefone, e-mail e contato de emergência; status ativo/arquivado. |
| Casos protéticos | `exo_cases`: paciente, arcada, tipo de prótese, elementos FDI, sistema/conexão de implante, material, cor, especificações de componentes, prazo, etapa, revisão e aprovação. |
| Agenda | `exo_appointments`: consultas/procedimentos, horários, paciente opcional, observações e estado; RLS restrita ao proprietário da clínica. |
| Arquivos | `exo_case_assets` registra metadados; bucket privado `exo-case-files` recebe STL, DICOM, PDF e imagens permitidas. `.r3d` não é enviado; caminho `<clinic_uuid>/<case_uuid>/<asset_uuid>.<ext>`. |

## Central implementada
- Servidor local Node disponível em `http://127.0.0.1:4175/`; login em `/portal.html`.
- `portal.html` oferece autenticação, onboarding, visão geral, cadastro ampliado, prontuário, retornos, agenda semanal, quadro de produção protética, ficha técnica, histórico e anexos privados.
- A central consulta e grava no ExoHG com `@supabase/supabase-js`; usa somente chave publishable em bundle de navegador, com configuração local ignorada pelo Git.
- O ExoArc abre pela linha do paciente. Não há fluxo de salvar/abrir projeto `.r3d` nem sincronização do estado do editor com o caso remoto.

## Implementação do fluxo clínico e protético — 18/11/2026
- Aplicadas no ExoHG as migrações `patient_and_prosthetic_workflow`, `production_stage_timeline` e `appointment_case_link`; `exo_appointments` confirmou RLS habilitado e políticas somente para usuário autenticado dono da clínica.
- O quadro de produção cobre entrada, pendências, conferência de arquivos, planejamento, desenho, aprovação, fabricação, qualidade, pronto, entregue e retrabalho. Etapas/aprovações entram no histórico.
- A agenda apresenta a semana, cria horários e atualiza status; a visão geral mostra próximos horários e casos vencidos.
- O cadastro básico fica separado do prontuário clínico; sexo registrado é opcional. Dados de saúde ficam no prontuário.
- Acesso segue restrito ao proprietário. Colaboração com laboratórios, planos/pagamentos e sincronização editor-caso estão pendentes.
- Em 18/11/2026, removidos da interface e do código ativo do editor os comandos e módulos de salvar/abrir `.r3d`; os STL importados permanecem na sessão.

## Segurança e privacidade como requisito de arquitetura
- RLS ativo nas tabelas Exo; políticas conferem proprietário da clínica. Adicionar papéis/equipe antes de permitir acesso compartilhado.
- UPDATE precisa de `USING` e `WITH CHECK`; permissões administrativas não podem vir de `user_metadata` editável pelo próprio usuário.
- Bucket privado, políticas de Storage por associação do usuário ao caso e links assinados de curta duração; não usar URL pública para exames.
- Minimizar dados pessoais nos logs. Dados vinculados à saúde são sensíveis pela LGPD; validar finalidade, hipótese legal, consentimento/aviso, retenção e atendimento de direitos com responsável jurídico/privacidade antes de produção.
- Proteger `service_role` em backend/segredos; o navegador usa somente chave publishable e depende de RLS.

## Próximos passos antes da operação com pacientes
- Configurar no Auth a URL de retorno local (`http://127.0.0.1:4175/portal.html`) e o envio/entrega de e-mails; confirmar configuração para produção.
- Integrar sincronização do editor com os casos e envio/recuperação de arquivos pelo bucket privado.
- Definir campos clínicos e de responsável legal, retenção e exclusão/arquivamento antes de inserir dados reais.

- Definir limites de tamanho/formato e retenção dos arquivos clínicos enviados ao bucket; `.r3d` permanece fora da nuvem.
- Revisar arquitetura e políticas RLS com casos reais de acesso autorizado/negado antes de carregar pacientes.

## Referências técnicas consultadas
- Supabase Auth: https://supabase.com/docs/guides/auth
- Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
- Storage privado: https://supabase.com/docs/guides/storage/buckets/fundamentals
- ANPD, perguntas frequentes sobre dados sensíveis: https://www.gov.br/anpd/pt-br/acesso-a-informacao/perguntas-frequentes

- Definir convite e papéis para compartilhar casos com laboratórios sem expor toda a clínica.
- Preços e produtos de cobrança foram criados em produção; integração permanece pendente de credenciais Stripe da aplicação e URL pública HTTPS para Checkout.

## Cobrança em produção e retenção R2 — 19/11/2026
- Na Stripe Exo Arc (produção), webhook `stripe-billing-webhook` criado e ativo para eventos de Checkout, assinaturas, faturas, reembolsos e disputas. O endpoint de assinatura fica no Vault do ExoHG; o Edge Function valida a assinatura pelo RPC `exo_verify_stripe_webhook_signature`.
- Aplicada a migration `exo_r2_retention_and_webhook_verification`. Os RPCs de expiração só retornam/confirmam dados com um token aleatório de 256 bits guardado no Vault; o mesmo token é segredo do Worker `exo-arc-case-files`.
- O Worker Cloudflare usa o bucket R2 `exo-patient-cases` e executa diariamente às 03:00 UTC. Apaga apenas caminhos R2 válidos registrados em `exo_case_assets` para pacientes com compra On Demand paga e expirada, sem retenção ativa e sem plano mensal vigente cobrindo a clínica. Após confirmar a exclusão, remove os metadados dos arquivos e zera `exo_arc_state`/`exo_arc_saved_at`; mantém cadastro clínico e histórico do caso.
- Assinatura de retenção ativa, outro período On Demand vigente ou plano mensal/trial vigente protege os arquivos. Reembolsos e disputas também alteram o estado da compra pelo webhook.
- A rotina não apaga objetos órfãos sem metadado correspondente. O processamento diário pode ocorrer até 24 horas depois do instante de expiração.
- O Checkout On Demand foi liberado no código após a rotina ser implantada. Para iniciar cobranças reais ainda é necessário configurar no Supabase Edge Function Secrets `STRIPE_SECRET_KEY` e `EXO_APP_URL` apontando para o domínio HTTPS público do sistema; não usar chave secreta no navegador ou em mensagem.

---
📌 **Conexão Cérebro:** [[000_Hub_Protese_Club]]
