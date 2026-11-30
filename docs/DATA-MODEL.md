# Dados, integrações e limites de responsabilidade

Este é um mapa operacional de alto nível. O schema autoritativo são as migrations em `supabase/migrations/`; confirme nelas nomes, tipos e constraints antes de escrever SQL.

## Entidades clínicas públicas

| Entidade | Papel |
| --- | --- |
| `exo_profiles` | Perfil vinculado ao usuário autenticado |
| `exo_clinics` | Clínica e proprietário |
| `exo_patients` | Pacientes e status ativo/arquivado |
| `exo_cases` | Casos protéticos, arcada, etapa e estado ExoArc |
| `exo_case_assets` | Metadados de STL, DICOM, PDF e imagens do caso |
| `exo_patient_clinical_records` | Registro clínico separado do cadastro básico |
| `exo_case_events` / `exo_follow_ups` | Histórico do caso e retornos |
| `exo_appointments` | Agenda da clínica |
| `exo_clinic_billing` | Assinatura, plano, incluídos e adicionais |
| `exo_on_demand_purchases` | Compra individual e retenção |
| `exo_stripe_webhook_events` | Idempotência e processamento dos webhooks |

Essas tabelas ficam no schema `public`, mas o acesso clínico é limitado por RLS e pela relação do usuário com a clínica. O bucket `exo-case-files` é privado; o caminho de objeto é composto por UUID de clínica, UUID de caso e nome seguro.

## Operações privadas

O schema `exo_ops_private` não é exposto a `anon` ou `authenticated` diretamente. A Central acessa os dados por funções RPC/Edge Function auditadas.

| Tabela | Finalidade |
| --- | --- |
| `staff` | Operadores, papel e situação |
| `clinic_rules` | Suspensão e limites específicos da clínica |
| `benefits` / `benefit_patients` | Testes e cortesias, inclusive teto de únicos |
| `user_suspensions` | Revogação operacional de acesso |
| `audit_log` | Antes/depois, motivo, ator e alvo |
| `storage_objects` / `storage_inventory` / `storage_reservations` / `storage_history` | Contabilidade, conferência e reservas do R2 |
| `requests` | Alterações que exigem dupla aprovação |
| `plan_versions` | Rascunhos e versões publicadas do catálogo |
| `admin_enrollments` | Bootstrap de administrador verificado |

## Regras de acesso efetivo

O RPC `exo_ops_private.clinic_access` calcula a situação no servidor. Suspensão vence qualquer outro estado; assinatura vigente vence benefício; depois vêm teste/cortesia e, por fim, On Demand/sem plano. Limites efetivos são os mais restritivos entre regra da clínica e benefício.

O acesso do paciente também considera status ativo, limite de pacientes únicos do teste e compras On Demand pagas. A UI não deve duplicar essa lógica com uma regra própria.

## Arquivos e armazenamento

O Worker R2 exige sessão Supabase válida, autorização do caso e acesso de cobrança. Upload multipart reserva bytes antes de receber partes e finaliza a contabilidade após confirmar o objeto. Reservas expiradas são tratadas pelo Worker. A retenção On Demand consulta RPCs protegidos por segredo no Vault; não apagar objetos diretamente no R2.

## Migrations e validação

As migrations devem ser aplicadas em ordem. Para validação isolada:

```powershell
$env:EXO_PGLITE_MODULE = 'C:\caminho\temporario\node_modules\@electric-sql\pglite\dist\index.js'
npm run check:operations-db
```

O teste local cobre interfaces simuladas de Auth, Storage e Vault; ele não substitui homologação com Supabase, Cloudflare R2 e Stripe de teste.
