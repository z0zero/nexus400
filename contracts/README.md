# Contracts

What every engine has to do, written once. The three engines, the oracle, the comparison and the pages all read this folder.

| Path | Content |
| --- | --- |
| [SPEC.md](SPEC.md) | The behaviour in words. When two files disagree, this one is right |
| [catalog](catalog) | Reference data, operations with their fields and approvers, roles, limits, fees, errors with their texts |
| [fixtures/seed-core.json](fixtures/seed-core.json) | The fresh bank, built by `tools/seed/build_core_seed.py` |
| [fixtures/scenarios](fixtures/scenarios) | Lists of commands, with a few results calculated by hand |
| [fixtures/expected](fixtures/expected) | The state of the bank after each scenario, calculated by the oracle in `tools/oracle` |
| [read-views.json](read-views.json) | Views that both databases define with the same columns |
| [schema](schema) | JSON Schemas of the scenarios, the answers and the expected documents |
| [openapi/nexus400.yaml](openapi/nexus400.yaml) | REST interface, built from `openapi/base.yaml`, the catalogues and the schemas |

All names, accounts, tax numbers, rails and rates are synthetic. [references.md](../docs/references.md) names the sources of the limits
that follow an official one, and [accounting.md](../docs/accounting.md) explains the rules with examples.

## Change a rule or add a scenario

Commands start in the root of the repository. `npm ci --prefix tools/contracts` comes once before them.

1. Change `SPEC.md` and the catalogues. `npm run build --prefix tools/contracts` writes the OpenAPI document again.
2. Add or change a file in `fixtures/scenarios`. Calculate the figures that matter by hand, put them into `anchors` and the calculation
   into the description.
3. Change the oracle, then let it calculate the expected documents. It writes nothing when a figure of step 2 is not met:

   ```
   python3 tools/oracle/run.py --all --write
   ```

   Read the difference with `git diff contracts/fixtures/expected` before you keep it.
4. Check everything:

   ```
   npm run check --prefix tools/contracts
   npm run validate --prefix tools/contracts
   python3 tools/oracle/run.py --all --check
   ```

5. Write the files that are made from this folder again: `python3 tools/seed/build_native_seed.py`, `python3 tools/seed/build_native_tests.py`,
   `npm run api:types --prefix web` and `node tools/rules/build-index.mjs`.

Then the engines follow. [CONTRIBUTING.md](../CONTRIBUTING.md#contract-first) has the order and the reasons.
