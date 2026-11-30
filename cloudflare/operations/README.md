# Central de Operações ExoArc

O runbook completo está em [`../../docs/OPERATIONS.md`](../../docs/OPERATIONS.md). Este arquivo mantém os detalhes específicos de validação, secrets e publicação do Worker.

## Validação local

```powershell
npm run serve:operations
npm run build:operations
npm run build:portal
npm test
```

Abra `http://127.0.0.1:4176/marco-6d8f2a/` para entrar com a credencial local de Operações. A senha fica armazenada como hash com salt fora do projeto e a sessão expira em 30 minutos. Depois do login, o servidor troca a senha por uma sessão Supabase temporária e consulta o ExoHG ao vivo através da Edge Function `exo-ops-bridge`; os tokens nunca chegam ao JavaScript. Se a conexão remota estiver indisponível, o painel entra em modo de consulta do snapshot e bloqueia alterações.

No modo local ao vivo, a ficha de cada clínica permite conceder/revogar teste ou cortesia, ajustar teto de pacientes e cota de armazenamento, suspender/restaurar acesso, gerenciar usuários e registrar versões do catálogo. Cada alteração passa pelo `exo_ops_dispatch` e gera auditoria. Trocas de assinatura Stripe continuam sujeitas à configuração de cobrança e ao fluxo de prévia/confirmação.

Para provisionar a credencial pela primeira vez, informe o e-mail ao script e digite a senha com entrada mascarada no PowerShell 7. Reinicie o servidor depois.

```powershell
Read-Host -MaskInput 'Senha local' | node scripts/setup-operations-local.mjs operador@example.com
```

O painel publicado continua exigindo Cloudflare Access e Supabase Auth. Em um computador sem credencial local, `EXO_OPS_ORIGIN` e `EXO_OPS_PATH` permitem redirecionar a entrada para o login publicado.

Para atualizar a consulta local, execute `scripts/operations-snapshot.sql` no ExoHG e passe o objeto da coluna `snapshot` em JSON na entrada padrão de `node scripts/import-operations-snapshot.mjs`. Com uma medição completa do bucket por prefixo da clínica, o objeto `storage.measurement` da ficha recebe `bytes`, `objects` e `at`. O servidor lê a consulta do diretório privado do usuário a cada acesso.

Para os testes SQL, instale `@electric-sql/pglite@0.6.1` em uma pasta temporária e informe em `EXO_PGLITE_MODULE` o caminho absoluto para `node_modules/@electric-sql/pglite/dist/index.js`. Rode `npm run check:operations-db`. O teste usa PostgreSQL embarcado e espelha as interfaces de Auth, Storage e Vault com estruturas de teste. Homologue as integrações com Supabase, R2 e Stripe nos ambientes de teste correspondentes.

## Configuração necessária para ativação

- Confirmar a organização **HG Tech** e o projeto **ExoHG** (`jzzlsvmypvdzodfuyxcp`) e a conta Cloudflare responsável pelo bucket `exo-patient-cases`.
- Provisionar um hostname interno específico para Operações. Criar uma aplicação do Cloudflare Access para o hostname inteiro, incluindo a API, com provedor de identidade da equipe, MFA a cada login, sessão de até 8 horas e regra restrita ao grupo de operadores. As confirmações sensíveis exigem token emitido nos últimos 15 minutos. A configuração desativa `workers.dev` e links de preview para a central.
- Fornecer à configuração de deploy `EXO_OPS_ORIGIN`, `EXO_OPS_PATH`, `EXO_OPS_ACCESS_ISSUER`, `EXO_OPS_ACCESS_AUD` e `EXO_OPS_RECOVERY_URL`. Use um caminho próprio de Operações com uma barra em cada ponta e um sufixo hexadecimal de 6 a 24 caracteres. A URL de recuperação deve ser o `/portal.html?flow=recovery` de produção, com a configuração de redirecionamento correspondente no Auth.
- Configurar como secrets do Worker `exo-arc-operations` a chave de servidor `SUPABASE_SERVICE_KEY`, a chave Stripe restrita `OPS_STRIPE_KEY` com permissões para consultar faturas e preços e gerenciar assinaturas, e `OPS_CONFIRMATION_SECRET` para assinar confirmações de cobrança. Use uma chave Stripe de sandbox em homologação.
- Configurar `R2_ACCOUNTING_SECRET` no Worker existente `exo-arc-case-files` e o valor correspondente `exo_r2_accounting_secret` no Vault do ExoHG. A rotina de retenção continua usando seu secret próprio.
- A primeira ativação usa um registro de autorização em `exo_ops_private.admin_enrollments`, vinculado ao UUID e e-mail do usuário no Supabase Auth. O Worker vincula o `sub` do Cloudflare Access uma única vez após autenticação do mesmo e-mail no Supabase. Para habilitar dupla aprovação, o bootstrap operacional precisa registrar pelo menos mais uma identidade administrativa verificada. Cada operador precisa de conta confirmada no Supabase Auth.

## Sequência de homologação e publicação

1. Homologar as migrations `20261127190552_exo_operations_console.sql` e `20261127194334_exo_operations_auth_bootstrap.sql` em um banco isolado com as migrations ExoArc anteriores. Confirmar RLS, grants e comportamento com tokens reais de teste.
2. Em janela coordenada, confirmar que não há expurgo R2 em execução, aplicar a migration e atualizar as Edge Functions de checkout, portal de cobrança, webhook e adicionais. Checkout e webhook novos precisam estar ativos antes de publicar uma versão de catálogo.
3. Compilar e publicar portal e editor antes da atualização do Worker de arquivos. O parâmetro de tamanho enviado pelos clientes novos é aceito pelo Worker antigo e passa a ser obrigatório no novo. Sessões com a interface antiga precisam recarregar para iniciar novos uploads.
4. Publicar o Worker de arquivos com o segredo de contabilidade configurado. Antes de impor um teto de armazenamento à clínica, concluir o inventário inicial no R2. A central permite conferir por clínica e sua rotina processa inventários em lotes.
5. Ativar o Worker de Operações no domínio dedicado depois de aplicar a política do Access. Conferir que acesso sem identidade, sem papel e por endpoints alternativos é negado.
6. Validar na sandbox a recuperação de conta, a cobrança simulada, uma troca explícita de versão, o cancelamento ao fim do período e o retorno do webhook. Validar o upload e o inventário em R2 de teste, incluindo perda de resposta e expiração de reserva.

## Regras operacionais

- O catálogo versiona os três planos mensais existentes com IDs de preços ativos em BRL. Publicar uma versão afeta as futuras contratações. Para uma assinatura em curso, simule e confirme a mudança na ficha da clínica. A modalidade On Demand mantém preços e retenção próprios.
- Testes e cortesias limitam os pacientes ativos e a quantidade de bytes no R2. Arquivar libera a vaga de paciente ativo. Quando o teste tem um limite de pacientes únicos, arquivar preserva a contagem acumulada. A cota da clínica pode ser mais restritiva. O estado de acesso é calculado no servidor e uma assinatura vigente tem prioridade sobre o benefício.
- No primeiro inventário, a cota pode bloquear novos uploads até a conferência. Uma reserva já autorizada conta no consumo até ser confirmada no R2 ou abortada. Divergências e reservas vencidas ficam visíveis na central.
- Suspensão da clínica bloqueia operações clínicas e mantém os registros de consulta. A rotina de retenção é independente e protege os dados cobertos por um benefício vigente. Uma clínica com expurgo já reivindicado aguarda a finalização antes de iniciar um novo benefício.
- Recuperação envia ao usuário o fluxo do Auth. Revogação e suspensão do usuário encerram sessões que davam acesso ao produto. Troca de e-mail, transferência e alterações de papéis exigem uma segunda aprovação e motivo. Contagens e exportações do painel não incluem nomes de pacientes nem conteúdo de arquivos clínicos.
- O Cloudflare Access é a primeira camada. A segunda usa a senha no Supabase Auth e uma sessão administrativa HTTP-only de até 30 minutos, sem expor tokens no JavaScript. O mesmo e-mail confirmado precisa estar nas duas identidades.

---
📌 **Conexão Cérebro:** [[000_Hub_Protese_Club]]
