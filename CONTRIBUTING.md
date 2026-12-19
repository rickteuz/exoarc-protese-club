# Contributing to ExoArc

Thank you for considering a contribution. ExoArc welcomes focused improvements to browser-based imaging, geometry and reproducibility. This is an engineering workbench; do not submit patient data, clinical claims, manufacturing approvals or credentials.

## Workflow

1. Check existing issues and pull requests. For larger changes, discuss the design through an issue first.
2. Fork the repository and create a branch from `main`.
3. Use Node.js 22, run `npm run setup` and `npm test`. The setup command installs both root and geometry dependencies.
4. Reproduce the problem with synthetic fixtures; write or update a regression test. For changes to the editor, verify the affected local interaction manually.
5. Run `git diff --check` and `npm run security:scan`; review dependencies and licenses.
6. Open a focused pull request with the observed behavior, rationale, test evidence and any limitations.

Useful starting points: synthetic imaging fixtures, mesh regression cases, accessibility checks, unit/coordinate documentation, and reproducibility manifests. Do not create duplicate or trivial PRs just to increase contribution counts.

## Review and licensing

Contributors must have the right to submit their original changes under the project's [MIT license](LICENSE). Identify third-party code or data, preserve attribution, and explain any new licensing obligations. Clinical datasets, even when believed de-identified, should not be committed; use synthetic fixtures.

Use [SECURITY.md](SECURITY.md) for security reports. For details in Portuguese, read [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).
