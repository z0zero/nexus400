# Contributing

Three engines follow one contract without sharing code. That only works when a change begins in the right place. The
[architecture](docs/architecture.md) explains the parts, [setup.md](docs/setup.md) installs what you need.

## Contract first

A rule of the bank changes in this order:

1. The text in [contracts/SPEC.md](contracts/SPEC.md) and the catalogues next to it. Only this text decides who is right.
2. The oracle in `tools/oracle`, a separate calculation in Python.
3. The scenarios and their expected documents. Calculate the new amounts by hand and write the calculation into the description of the
   scenario. [contracts/README.md](contracts/README.md) has the commands.
4. The three engines: `server`, `native/ibmi` and `web/src/engine`. Write each from the contract, never by copying from another one.
5. The rule index and the evidence that the change made old.

When an engine and the expected document disagree, find out which one contradicts the text. Do not adjust a test until you know. If the
text allows both, make the text clear first.

A change of the REST interface starts in the catalogues and in [openapi](contracts/openapi). The types of the pages are generated from it.
Decisions that shape more than one part get a record in [docs/adr](docs/adr/README.md).

## Principles

- Money is never a floating point number. Java uses `BigDecimal`, the browser whole minor units, RPG packed decimals.
- An engine that cannot answer says so. No other engine answers in its place.
- Results of the simulation, the Java server, the interpreter and an IBM i stay apart, in code, on the pages and in documents.
- No test is weakened and no scenario gets a special case to make something pass.
- Every text on a page exists in English and Indonesian. Code, comments and documents are in English.
- Use synthetic data only, with the markers that the existing data has.

## Before you commit

Run the checks for what you changed. [setup.md](docs/setup.md#tests) says what each needs.

| You changed | Run |
| --- | --- |
| `contracts` | `npm run check --prefix tools/contracts`, `npm run validate --prefix tools/contracts`, `python3 tools/oracle/run.py --all --check`, then the rows of all engines |
| `server` | `mvn -f server/pom.xml verify` |
| `web` | `npm run typecheck --prefix web`, `npm run lint --prefix web`, `npm test --prefix web`, `npm run parity --prefix web`, and the browser tests of the pages you touched |
| `native/ibmi` | `tools/native-check.sh --so tools/quality/sourceorbit/node_modules/.bin/so` |
| `tools` | the tests in the folder of the tool |
| Any document | `node tools/docs/check.mjs` |
| Anything a rule points to | `node tools/rules/build-index.mjs`, and commit the index |
| A dependency | `node tools/quality/licences.mjs`, and the lists in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) with the commands that stand there |

[ci.yml](.github/workflows/ci.yml) runs all of them. A new dependency needs a reason, a fixed version and an accepted licence.

## Evidence and claims

Files in `evidence` are written by the tools and never by hand. After a change that they cover, repeat the run and commit the result
together with `evidence/index.json`. [tools/evidence](tools/evidence/README.md) has the commands.

A document that says something about the state of the project uses one of the five labels of [evidence.md](docs/evidence.md), with its scope.
When in doubt take the weaker one. Nothing about an IBM i is called verified before a real run is recorded, and `tools/docs/check.mjs`
refuses it.

## Commits and branches

- Work on a branch named after its kind and subject, for example `feat/standing-orders` or `fix/till-rounding`.
- Make small commits that each leave the checks green.
- The subject has the form `type(scope): what the commit does`, in the imperative: `fix(server): keep the reason of a refused reversal`.
  Types are `feat`, `fix`, `test`, `docs`, `refactor`, `perf`, `build`, `ci` and `chore`.
- The body says why, when the subject does not. It names what was not checked.

A weakness goes to [SECURITY.md](SECURITY.md) and not into a public issue. Contributions are published under the [MIT License](LICENSE).
