# Documentação técnica do ExoArc

Esta pasta contém somente documentos técnicos do editor 3D e da infraestrutura do ExoArc.

Os documentos foram separados das notas comerciais, reuniões, propostas, áudios e dossiês pessoais. Esses materiais continuam fora deste repositório e não são necessários para executar o sistema.

## Conteúdo

- [`ARCHITECTURE.md`](ARCHITECTURE.md): entradas, camadas e limites do sistema.
- [`CONTRIBUTING.md`](CONTRIBUTING.md): fluxo local, testes e pull requests.
- [`DEVELOPMENT.md`](DEVELOPMENT.md): mapa de módulos, testes e como alterar cada subsistema.
- [`OPERATIONS.md`](OPERATIONS.md): execução local, Central de Operações, Cloudflare Access e publicação.
- [`DATA-MODEL.md`](DATA-MODEL.md): entidades clínicas, schema privado, RLS, billing e R2.
- [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md): diagnóstico de login, DICOM, R2, build e CI.
- [`../SECURITY.md`](../SECURITY.md): regras de privacidade e relato de vulnerabilidades.
- `project/`: especificações técnicas neutras do produto e da infraestrutura.
- `reference/`: capturas e prompts de revisão visual que não são carregados em runtime.
- O código executável permanece na raiz do repositório para preservar os comandos locais existentes.

Não coloque aqui prontuários, DICOM/STL de pacientes, credenciais, chaves privadas ou arquivos `.env`. O `.gitignore` bloqueia os arquivos locais de configuração; use `.env.example` apenas como modelo.
