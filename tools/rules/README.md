# Rule index

Joins every business rule of the contract with its code in the three engines and with an example from a scenario. The
rule explorer and the architecture page of the web read the result.

| File | Content |
| --- | --- |
| `index/links.json` | Declared by hand: paragraph of the specification, symbols, scenarios, example of each rule, and the rules of each decision |
| `index/texts.en.json`, `index/texts.id.json` | The words of each rule and decision. The titles of the scenarios are in `web/src/i18n/scenarios.*.ts` |
| `symbols.mjs`, `spec.mjs`, `formula.mjs`, `example.mjs`, `decision.mjs` | Find a declaration, find a paragraph, work out a formula, read a scenario, read a record of `docs/adr` |
| `build-index.mjs` | Writes `web/src/data/generated`, so the static site needs no repository |

```sh
node tools/rules/build-index.mjs            # after a change of a source, the contract, a scenario or a text
node tools/rules/build-index.mjs --check    # for CI: fails when the generated files are not current
node --test 'tools/rules/*.test.mjs'
```

A link names a file and a symbol, never a line: `ops/nxtrf#nxTransfer`. The build stops when a symbol, a paragraph, a
step or a figure is gone, when a transaction code, a message or an operation has no rule, and when a decision lacks its
text in one language. After a merge that touches an engine, the contract or `docs/adr`, build the generated files again.
They are never merged by hand.

`build_vectors.py` and `vectors.json` belong to the calculation tests of the RPG modules.
