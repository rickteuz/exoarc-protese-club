# ExoArc — browser-based dental geometry and imaging workbench

[Português](README.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE)

[![ExoArc CI](https://github.com/rickteuz/exoarc-protese-club/actions/workflows/ci.yml/badge.svg)](https://github.com/rickteuz/exoarc-protese-club/actions/workflows/ci.yml)

ExoArc is an early-stage browser-based engineering workbench for exploring dental prosthetic structures using STL surface geometry and DICOM imaging. Its original software code is available under MIT. It aims to make imaging and geometry workflows more transparent, reproducible and accessible to software developers and research-oriented engineering teams.

## What the project provides

- STL surface inspection and interactive WebGL-based geometry editing.
- DICOM volume processing, multiplanar reslicing, registration, segmentation handling and display.
- Parameterized structure previews, geometric fit and clearance checks, and mesh cleanup.
- Independent digital STL re-verification and reproducibility metadata.
- A browser-based workbench and an optional hosted clinical-management integration (not required to run the core test suite).

The implementation uses JavaScript ES modules, Three.js, manifold-3d, web workers and Node's test runner. Geometry, imaging and export modules are separated into focused files, with engineering regression tests alongside them. See [architecture](docs/ARCHITECTURE.md) and [digital-readiness limitations](docs/CLINICAL_READINESS.md).

## Quick start for developers

Requirements: Node.js 22, npm, and a modern WebGL-capable browser.

```sh
git clone https://github.com/rickteuz/exoarc-protese-club.git
cd exoarc-protese-club
npm run setup
npm test
npm run serve:local
```

Open http://127.0.0.1:4175/ to explore the local editor. If testing the portal or persistence, follow the Portuguese [setup instructions](README.md#instalação-local) using an isolated test environment and your own permitted configuration. Never use real patient records or production credentials to test contributions.

The core test suite installs dependencies in both the repository root and `geometry-deps/`. Some regression tests require locally supplied synthetic fixtures and are skipped when their environment variables are absent.

## Contribution priorities

- Reproducible synthetic DICOM and STL regression fixtures.
- Geometry validation under degenerate, open, non-manifold and numerically difficult meshes.
- Interoperability documentation for units, coordinates, orientation and transfer syntaxes.
- Accessibility of the 3D viewer and keyboard navigation.
- Deterministic benchmark and reproducibility tooling.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to submit focused changes. Report actual bugs rather than synthetic activity or duplicate issues.

## Intended use and limitations

This is engineering and visualization software, not a clinically validated medical device. Digital checks do not establish clinical suitability, manufacturing tolerances, material performance or regulatory compliance. Do not use study exports as clinical or fabrication approvals. Professional assessment and independent validation remain necessary.

Repository activity and downstream adoption are early-stage. We welcome verifiable reports of integrations, reproducible benchmarks and genuine contributions; no download, clinical-validation or usage figures are assumed.

## License

Original code and original technical documentation are [MIT-licensed](LICENSE). Third-party code, the demonstration anatomical model, and branding are governed separately; see [third-party notices](THIRD_PARTY_NOTICES.md) and [model attribution](ATRIBUICAO_MODELO.md).
