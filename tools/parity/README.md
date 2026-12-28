# Parity

Runs the scenarios of `contracts/fixtures/scenarios` on every engine and compares what comes out with
`contracts/fixtures/expected`: the result and error code of each step, the journals, balances, general ledger, deposits, loans, open
items and the business day. Needs Node.js 22.18 or later, and `npm ci` in `web`.

```
node tools/parity/run.mjs simulation
node tools/parity/run.mjs oracle simulation reference stand-in native
node tools/evidence/index.mjs
```

| Engine | What runs | Needs | Class of the evidence |
|---|---|---|---|
| `oracle` | The independent calculation in Python that the expected documents come from. A match says that they can be made again. | Python 3.11 | `ORACLE` |
| `simulation` | The TypeScript engine of the web application, in Node.js | `npm ci` in `web` | `SIMULATION` |
| `reference` | The server image with its own empty PostgreSQL | Docker | `REFERENCE` |
| `stand-in` | The RPG source of `native/ibmi`, read by the interpreter of `tools/rpgrun`, with PostgreSQL in the place of Db2 for i | PostgreSQL 16 programs | `INTERPRETED_STAND_IN` |
| `native` | The RPG programs on an IBM i, through the server in native mode | An IBM i | `NATIVE` |

Each run writes `evidence/parity/ENGINE.json` with date, commit, digest of the contract, machine, command and one result per
scenario. It refuses to start while the tested files have uncommitted changes, because the file names the commit.

| Result | Meaning |
|---|---|
| `MATCH` | The document is the expected one, character for character. The file keeps the SHA-256 of both. |
| `DIFFERS` | Something is different, or the engine found something wrong itself. The file keeps every place and the document. |
| `PENDING` | Nothing was compared: no IBM i is configured, it did not answer, or its build lacks an operation. |

Exit codes: 0 all match, 1 a scenario differs, 2 the run could not be recorded, 3 none differs and some are pending.

## Nothing is filled in from another engine

- A document has to name the engine it is asked from. Anything else ends the run.
- The interpreted RPG source has a class of its own. Its documents name no engine, so they cannot pass for native ones.
- `tools/evidence/index.mjs --check` reads every file again. It fails when a match has another digest than the expected document,
  when a summary is not that of its results, or when a native result has no documents from an IBM i beside it.

## With an IBM i

1. Prepare the IBM i and the server as `server/docs/native-mode.md` says under "Parity run on an IBM i", steps 1 to 4. The driver
   needs the trust store in `JAVA_TOOL_OPTIONS`.
2. `node tools/parity/run.mjs native --beside evidence/native/<UTC time>`, with the directory that holds the logs of the build. The
   documents and the log of the server go to `parity` in it, unedited. Without `--beside` a new directory is made.
3. Read `server.log` for names of hosts and jobs before you publish it.
4. `python3 tools/evidence/native_manifest.py write evidence/native/<UTC time>`, then `node tools/evidence/index.mjs`, and commit
   `evidence`.

A run that was made with the server alone, as step 5 of that document describes, is read with
`node tools/parity/run.mjs native --from evidence/native/<UTC time>/parity`.

## The comparison

`web/src/pages/parity/compare.ts` holds it. The dashboard uses the same file, so a visitor who runs a scenario in the browser gets the
verdict that this tool would record. `web/test/parity/compare.test.ts` changes a balance, an amount, a side, an error code and a
status in every scenario that has one, and expects exactly that place to be reported.
