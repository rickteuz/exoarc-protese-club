# Segurança e privacidade

O repositório é privado e deve continuar privado. O sistema lida com planejamento odontológico e pode receber dados clínicos identificáveis; portanto, o GitHub não é armazenamento de casos de pacientes.

## Nunca versionar

- `.env`, `.env.local` ou chaves de serviço.
- DICOM, STL ou imagens identificáveis de pacientes.
- Dumps de banco, tokens, credenciais, certificados ou arquivos de sessão.
- `node_modules/`, bundles e configurações geradas.

## Configuração

O navegador usa apenas a chave publishable definida em `.env.local`. Chaves `service_role`, segredos Stripe e credenciais Cloudflare devem permanecer em Edge Functions, Workers ou secrets do ambiente de deploy.

## Relato de vulnerabilidade

Não publique detalhes de segurança em issue pública. Informe o mantenedor do projeto por um canal privado, incluindo o commit afetado, impacto, passos mínimos para reproduzir e uma sugestão de correção. Não envie dados de pacientes como prova.
