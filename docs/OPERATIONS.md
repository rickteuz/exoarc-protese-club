# Operação e administração

Este runbook descreve como executar o ExoArc, entrar na Central de Operações e diagnosticar integrações. Ele é baseado nos scripts e Workers deste repositório; não substitui a configuração do projeto ExoHG, do Cloudflare ou da Stripe.

## Ambientes e portas

| Serviço | Comando | Endereço local | Finalidade |
| --- | --- | --- | --- |
| Editor e portal | `npm run build:portal` + `npm run serve:local` | `http://127.0.0.1:4175/` | Planejamento 3D e central da clínica |
| Harness DICOM | `npm run serve:dicom` | `http://127.0.0.1:4183/` | Validação isolada de cortes e volume |
| Central local | `npm run serve:operations` | `http://127.0.0.1:4176/marco-6d8f2a/` | Administração local |

Os servidores locais escutam somente em `127.0.0.1`. Não publique essas portas diretamente na internet. O caminho local da Central é deliberadamente específico, mas a segurança real vem da credencial local, da sessão HTTP-only e da autorização no ExoHG; não trate o caminho como segredo.

## Preparação inicial

1. Execute `npm run setup` na raiz.
2. Copie `.env.example` para `.env.local` e preencha `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` e, quando usado, `VITE_EXO_R2_API_URL`.
3. Para usar o portal, configure no Supabase Auth as Redirect URLs locais e de produção que realmente serão usadas.
4. Para habilitar a Central local, configure uma credencial neste computador:

```powershell
Read-Host -MaskInput 'Senha local' | node scripts/setup-operations-local.mjs operador@example.com
```

O arquivo da credencial fica fora do repositório. Não copie a senha para `.env.local`, scripts, issues ou commits. Se já existir uma credencial, o script recusa sobrescrevê-la.

5. Inicie `npm run serve:operations` e entre com o e-mail e a senha provisionados. Quando a ponte com o ExoHG estiver disponível, a interface mostra **Local · ExoHG ao vivo**; sem ela, mostra um snapshot de consulta e bloqueia alterações.

## O que a Central administra

As páginas e ações são definidas em `cloudflare/operations/public/console.mjs` e autorizadas pela Edge Function `supabase/functions/exo-ops-bridge`.

- **Visão geral:** clínicas, usuários, pacientes ativos, assinaturas, testes, cortesias e métricas R2 disponíveis.
- **Clínicas:** busca, situação de acesso, pacientes, cota, exportação da página e ficha detalhada.
- **Usuários:** confirmação de e-mail, suspensão/restauração, revogação de sessões e envio de recuperação de senha.
- **Ficha da clínica:** resumo, proprietário, cobrança, benefícios, armazenamento e histórico administrativo.
- **Testes e cortesias:** tipo, vigência, teto de pacientes ativos, teto de pacientes únicos para teste, cota em GB, motivo e revogação.
- **Planos e cobrança:** catálogo, rascunho/publicação de versões, prévia de troca de plano, cancelamento no fim do período e consulta de faturas.
- **Armazenamento:** inventário confirmado no R2, objetos sem vínculo, reservas de upload, histórico e cota.
- **Operação:** eventos de webhook, reservas vencidas e lotes de retenção em andamento.
- **Equipe:** operadores, papéis e aprovações pendentes.
- **Auditoria:** ação, operador, motivo e, quando disponível, estado anterior e posterior.

### Regras importantes da interface

- Toda alteração administrativa exige motivo e é registrada no `audit_log`.
- Transferência de clínica, troca de e-mail e alteração de operador são solicitação de dupla aprovação; o próprio solicitante não pode aprovar.
- Benefício vigente precisa ser substituído explicitamente. Assinatura vigente tem prioridade sobre teste/cortesia.
- O inventário R2 deve ser concluído antes de impor uma nova cota. Reservas abertas também contam até completar ou abortar.
- Exportações da Central não incluem nomes de pacientes nem conteúdo dos arquivos clínicos.

## Central publicada no Cloudflare

O Worker é montado por `cloudflare/operations/cloudflare.config.ts` e usa uma origem e um caminho configurados por secrets/variáveis de deploy:

| Configuração | Uso |
| --- | --- |
| `EXO_OPS_ORIGIN` | Origem HTTPS dedicada da Central |
| `EXO_OPS_PATH` | Caminho específico, com `/` nas duas pontas e sufixo hexadecimal |
| `EXO_OPS_ACCESS_ISSUER` / `EXO_OPS_ACCESS_AUD` | Validação da assertion do Cloudflare Access |
| `EXO_OPS_RECOVERY_URL` | Retorno HTTPS do fluxo de recuperação do portal |

Antes de publicar:

1. Crie uma aplicação Cloudflare Access para o hostname completo, incluindo API.
2. Restrinja a um grupo de operadores e exija MFA.
3. Confirme que `workers.dev`, previews e endpoints alternativos não entram na política.
4. Configure os secrets do Worker: `SUPABASE_SERVICE_KEY`, `OPS_STRIPE_KEY` e `OPS_CONFIRMATION_SECRET`.
5. Configure os secrets do Worker R2: `R2_ACCOUNTING_SECRET` e o segredo de retenção já utilizado pelo projeto.
6. Verifique que cada operador possui conta confirmada no Supabase Auth e identidade correspondente no Access.

O caminho de produção só é aceito quando a origem é HTTPS, não é `workers.dev` e corresponde ao formato validado em `cloudflare/operations/routing.mjs`.

## Fluxo de publicação e rollback

1. Rode `npm test`, `npm audit --audit-level=high`, `npm run build` e `git diff --check`.
2. Homologue migrations e Edge Functions em um banco isolado.
3. Publique portal/editor e, depois, Worker de arquivos e Worker de Operações.
4. Teste login, uma leitura, uma alteração com motivo, auditoria, inventário R2, cobrança sandbox e recuperação de conta.
5. Se algo falhar, desative a rota no Access ou reverta o Worker para a versão anterior; não apague migrations já aplicadas. Preserve a auditoria e investigue o evento no Supabase/Cloudflare.

Não faça rollback apagando dados clínicos, objetos R2 ou registros de auditoria. Alterações de schema devem ser uma nova migration compatível.

## Dados e privacidade

O painel trabalha com indicadores administrativos. DICOM, STL, prontuários, tokens e chaves privadas nunca devem ser colocados no repositório ou em logs. Para detalhes de RLS, buckets, retenção e cobrança, leia [`DATA-MODEL.md`](DATA-MODEL.md), [`SECURITY.md`](../SECURITY.md) e [`cloudflare/operations/README.md`](../cloudflare/operations/README.md).
