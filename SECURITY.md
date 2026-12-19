# Segurança e privacidade

O repositório é público para o desenvolvimento do software e da documentação, mas o sistema pode receber dados clínicos identificáveis. O GitHub não é armazenamento de casos de pacientes. Não compartilhe dados reais, credenciais ou detalhes exploráveis de vulnerabilidades em issues, pull requests ou comentários públicos.

## Relato responsável / Responsible disclosure

Use a opção de reporte privado de vulnerabilidades do GitHub, se estiver disponível neste repositório. Caso contrário, solicite ao mantenedor um canal privado sem publicar detalhes técnicos sensíveis. Include a minimal reproduction with synthetic data only; do not send patient records, credentials, or production access information. Allow the maintainer time to investigate before public disclosure.

## Nunca versionar

- `.env`, `.env.local` ou chaves de serviço.
- DICOM, STL ou imagens identificáveis de pacientes.
- Dumps de banco, tokens, credenciais, certificados ou arquivos de sessão.
- `node_modules/`, bundles e configurações geradas.

O arquivo `.env.local` é ignorado pelo Git e não é versionado. A chave `sb_publishable_` pode aparecer no bundle do navegador porque é uma chave pública limitada pelo Supabase; isso não se aplica a `service_role`, Stripe, R2 ou outros segredos. Rode `npm run security:scan` antes de cada publicação para bloquear arquivos de ambiente rastreados e padrões conhecidos de credenciais.

## Configuração

O navegador usa apenas a chave publishable definida em `.env.local`. Chaves `service_role`, segredos Stripe e credenciais Cloudflare devem permanecer em Edge Functions, Workers ou secrets do ambiente de deploy.

## Verificação de 2026-12-08

- **HTTPS:** o domínio Vercel observado responde com redirecionamento HTTP 308 e HSTS. `vercel.json` define CSP, proteção contra frames e MIME sniffing, política de referenciador e permissões. Confira esses headers novamente após publicar a versão.
- **Login:** o painel de Operações exige Cloudflare Access, senha Supabase e usa cookie `__Host-` com `Secure`, `HttpOnly` e `SameSite=Strict`. O portal usa Supabase Auth com MFA. Os tokens do portal persistem no armazenamento do navegador; migrá-los para cookie `HttpOnly` exige um backend de sessão e não foi feito nesta revisão.
- **Bots:** há limites temporários no Supabase Auth e nos Workers; o novo limite de borda na API de arquivos atua antes da consulta ao Supabase. Isso não impede todos os ataques distribuídos nem garante que um usuário legítimo nunca receba 429. Habilitar CAPTCHA no Supabase requer Turnstile/hCaptcha e integração em **todos** os clientes de login (portal e Operações) antes de ativar a exigência global. Nunca usar bloqueio permanente por conta após tentativas falhas.
- **CORS e CSRF:** os Workers aceitam apenas origens configuradas; a API de arquivos usa Bearer token, sem autenticação por cookie, e Operações exige `Origin` exato em POST. Continuar exigindo autenticação e RLS em cada operação, independentemente de CORS.
- **Banco e SQL:** RLS está ativa nas tabelas públicas `exo_*` examinadas; nenhuma política dessas tabelas foi atribuída a `anon` ou concedeu acesso incondicional. O portal usa a API parametrizada do Supabase. O consultor de segurança do Supabase ainda aponta três funções `SECURITY DEFINER` públicas para `anon`, protegidas por segredo de alta entropia. A mudança de grants requer adaptar e publicar o Worker R2 simultaneamente; revogação isolada interrompe os envios e a retenção.
- **Senhas e segredos:** Supabase Auth armazena hashes bcrypt com salt, segundo a documentação do provedor. A proteção contra senhas vazadas aparece desativada no consultor do projeto e precisa ser habilitada em Auth. A busca local por padrões de chaves privadas e credenciais de produção não encontrou correspondências nos arquivos de código examinados; esse resultado não substitui scanner de histórico Git e rotação de segredos expostos.
- **Arquivos e entradas:** a API R2 agora restringe extensões, MIME correspondente e tamanho total de 50 MB e verifica a assinatura inicial antes de aceitar a primeira parte. PDFs e DICOM precisam de validação estrutural profunda, antivírus/sandbox e revisão de limites de descompressão antes de serem considerados seguros para processamento automatizado. Downloads são anexos com `nosniff`.
- **XSS e erros:** páginas Vercel têm CSP sem JavaScript inline genérico e conteúdo dinâmico sensível passa por escape ou `textContent` nos fluxos revisados. A biblioteca de extração RAR de DICOM ainda usa `new Function`, portanto a CSP mantém `unsafe-eval` para preservar esse recurso; substituí-la é uma pendência. APIs devolvem erros genéricos para falhas internas.
- **Diagnóstico:** as rotas `GET /api/debug` e `GET /api/debug_security` ficam atrás de Cloudflare Access, sessão atual do operador e controle de origem da aplicação. Elas devolvem somente booleanos de configuração e data de geração; não retornam tokens, chaves, e-mails, dados de pacientes ou conteúdo do banco.
- **Criptografia:** TLS protege o tráfego e Supabase/R2 fornecem criptografia em repouso. Não há criptografia de campos clínicos controlada pelo aplicativo. Para adicioná-la, definir gestão de chaves, rotação, recuperação e migração de dados antes de alterar o armazenamento.

Os itens acima descrevem controles verificados no código ou no provedor e pendências específicas; não constituem certificação para uso clínico.

### Termos e política

`termos-de-uso.html` e `politica-de-privacidade.html` estão vinculados na tela de login e em Configurações. Os textos deixam explícitos o caráter de apoio, a revisão profissional, a necessidade de validação clínica/regulatória e a responsabilidade da clínica. Eles não tentam excluir direitos obrigatórios nem substituem a revisão jurídica da identidade da operadora, contatos, bases legais, contratos e foro.

### Publicação coordenada da API de arquivos

O Worker remoto estava em uma versão anterior à implementação local de contabilidade R2 e não tinha o binding secreto `R2_ACCOUNTING_SECRET`. A versão anterior foi comparada com o código local, um segredo aleatório de 256 bits foi criado no Supabase Vault e configurado no Worker, e a nova versão foi publicada. Os bindings `R2_ACCOUNTING_SECRET` e `R2_RETENTION_SECRET` foram conferidos após o deploy. O teste público confirmou 401 para origem permitida sem sessão e 403 para origem não permitida. Não foi feito upload de arquivo clínico real nesse teste. O padrão atual permite o domínio Vercel de produção e os dois endereços de desenvolvimento já usados pelo projeto; domínios adicionais exigem configuração explícita.

## Relato de vulnerabilidade

Não publique detalhes de segurança em issue pública. Informe o mantenedor do projeto por um canal privado, incluindo o commit afetado, impacto, passos mínimos para reproduzir e uma sugestão de correção. Não envie dados de pacientes como prova.
