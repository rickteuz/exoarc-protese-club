# Diagnóstico rápido

## O editor não abre ou o portal fica sem configuração

- Confirme que o processo foi iniciado por `npm run serve:local`, não por `file://`.
- Rode `Copy-Item .env.example .env.local` e preencha as três variáveis necessárias.
- Rode `npm run build:portal` novamente. Os arquivos `*-config.generated.js` são gerados e ignorados pelo Git.
- Verifique se a URL do Supabase tem o formato `https://<projeto>.supabase.co`.

## Login do portal volta para a tela inicial

Confirme a Redirect URL no Supabase Auth para o endereço exato usado pelo navegador (`127.0.0.1` e `localhost` são origens diferentes). Não misture as URLs do portal com a rota da Central de Operações.

## A Central local mostra “credencial não configurada”

Provisione a credencial no mesmo computador e usuário que iniciará o Node:

```powershell
Read-Host -MaskInput 'Senha local' | node scripts/setup-operations-local.mjs operador@example.com
```

Depois reinicie `npm run serve:operations`. A credencial local não é a senha do banco nem substitui a conta confirmada no Supabase.

## A Central está em modo de consulta

Isso significa que o login local funcionou, mas a ponte `exo-ops-bridge` não conseguiu trocar a senha por um token Supabase ou o ExoHG recusou a sessão. Confira `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, confirmação do e-mail e a disponibilidade da Edge Function. O modo snapshot permite leitura, mas bloqueia mutações por segurança.

## A Central publicada não abre

Verifique, nesta ordem:

1. identidade e MFA no Cloudflare Access;
2. hostname HTTPS e caminho configurados em `EXO_OPS_ORIGIN`/`EXO_OPS_PATH`;
3. issuer e audience da assertion;
4. secrets do Worker (`SUPABASE_SERVICE_KEY`, Stripe e confirmação);
5. sessão Supabase confirmada e papel do operador.

Não tente contornar Access alterando o caminho ou usando `workers.dev`.

## Upload R2 falha

- Confirme `VITE_EXO_R2_API_URL` e as origens permitidas no Worker.
- Veja se a sessão ainda é válida e se o paciente/caso pertence à clínica.
- Confira cota, reserva de bytes e limites por parte (16 MiB).
- Não faça upload direto no bucket; use os endpoints `/v1/cases/<case-id>/multipart` e `/objects`.

## Cortes DICOM não aparecem ou ficam desalinhados

- Use `npm run serve:dicom` para separar problema de UI do problema de leitura.
- Confirme que o conjunto DICOM pertence ao mesmo exame e que os cortes carregam no painel.
- Verifique unidade, orientação e referências antes de registrar STL/DICOM.
- Não declare nervos, SEG ou tecido mole se o arquivo não os fornecer; a ausência deve permanecer explícita.

## Testes opcionais estão pulados

Os testes que dependem de dados reais só executam quando as variáveis de fixture estão presentes:

```powershell
$env:TEST_STL = 'C:\dados\referencia.stl'
$env:TEST_PLAN = 'C:\dados\plano.json'
npm test
```

Sem fixtures, a suíte unitária continua válida; não coloque esses arquivos no repositório.

## Build ou CI falha

Execute a sequência limpa:

```powershell
npm ci
npm test
npm audit --audit-level=high
npm run build
git diff --check
```

Se houver diferença somente em bundles/configurações ignorados, não os force para o Git. Consulte [`CONTRIBUTING.md`](CONTRIBUTING.md) antes de abrir o pull request.
