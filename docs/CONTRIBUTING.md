# Contribuição

## Fluxo local

```powershell
npm run setup
Copy-Item .env.example .env.local
# preencha os valores locais sem commitar .env.local
npm run build
npm test
npm run serve:local
```

Para alterações no editor, valide também o fluxo visual correspondente no navegador. Para alterações em DICOM, geometria, billing ou autenticação, inclua ou atualize um teste de regressão antes do commit.

## Commits e branches

- Use commits curtos e convencionais: `feat:`, `fix:`, `refactor:`, `test:`, `docs:` ou `chore:`.
- Trabalhe em uma branch de tarefa e abra pull request para `main`.
- Não faça force-push em `main`.
- O workflow de CI executa `npm run setup` e `npm test` em pushes para `main` e pull requests.

## Antes de enviar

```powershell
git diff --check
npm test
npm audit --audit-level=high
```

Confirme que `git status --short` não mostra `.env`, arquivos de pacientes, bundles gerados ou diretórios de dependências.
