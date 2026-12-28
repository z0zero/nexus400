# Contracts

Shared source of truth for the native engine, the reference engine, the browser simulation, the parity tools and the user interface.

| Path | Content |
| --- | --- |
| `SPEC.md` | Normative engine behaviour |
| `catalog/` | Reference data and the operation, role and error catalogues |
| `fixtures/seed-core.json` | Deterministic core data, built by `tools/seed/build_core_seed.py` |
| `fixtures/scenarios/` | Parity scenarios with hand-calculated anchors |
| `fixtures/expected/` | Expected normalised outcomes from the independent Python oracle |
| `read-views.json` | Read views both databases must expose with identical columns |
| `schema/` | JSON Schemas for scenarios, command results and normalised state |
| `openapi/nexus400.yaml` | REST contract |

All names, accounts, tax numbers, rails and rates are synthetic. Official limits used as illustrative parameters are cited in `docs/references.md`.
