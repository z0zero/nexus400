# Nexus400

Nexus400 is the sandbox of a small Indonesian bank: accounts, cash, payments, deposits, loans, foreign exchange, the general ledger and
the batches of a business day. The same business rules are written three times, as RPG programs with Db2 for IBM i, as a Java server
with PostgreSQL, and as TypeScript in the browser, and shared scenarios compare the results. All data is synthetic, and nothing here is
fit for real money.

## Start it

| You want | You need | Command | Then open |
| --- | --- | --- | --- |
| **Look at it**, simulated in the browser | Node 22.12 or later | `npm ci --prefix web && npm run dev --prefix web` | http://localhost:4300 |
| **The Java server** with PostgreSQL | Docker with Compose | `docker compose up --build --wait` | http://localhost:8088, sign in as `TELLER01`, password `nexus400-sandbox` |
| **The RPG programs** | an IBM i 7.5 that you may use | see [docs/native-operations.md](docs/native-operations.md) | a 5250 session |

Run the commands in the root of the repository. [docs/setup.md](docs/setup.md) covers Linux, macOS and Windows, all settings and how to
clean up. When something fails, look into [docs/troubleshooting.md](docs/troubleshooting.md).

## What it looks like

The same transfer as a web form and as a 5250 screen. The second one is drawn by the web page, not by an IBM i.

![Web form for an internal transfer of 500,000 rupiah between two accounts. Beside the fields a table shows the debit and the credit that will be posted, with a difference of zero.](docs/images/transfer-web.webp)

![The same transfer as a green 5250 screen with the program name NXTRF01, the same accounts and amount, and the function keys at the bottom.](docs/images/transfer-5250.webp)

## What runs and what does not

| Part | Status |
| --- | --- |
| Simulation in the browser | LOCALLY VERIFIED: 68 of 68 shared scenarios give the expected result, [evidence](evidence/parity/simulation.json) |
| Java server with PostgreSQL | LOCALLY VERIFIED: 68 of 68 shared scenarios give the expected result, [evidence](evidence/parity/reference.json) |
| Programs for IBM i: RPG, CL, DDS and Db2 | STATICALLY REVIEWED: checked by tools, and the RPG run by an interpreter on Linux, [evidence](evidence/parity/stand-in.json). NATIVE VERIFICATION PENDING: they have never been compiled or run on an IBM i |
| Public demo | BLOCKED: nothing has been deployed, because no public host was used |

"Locally" means one development machine. [docs/evidence.md](docs/evidence.md) explains the labels and gives the status of every part,
[docs/limitations.md](docs/limitations.md) names what is simplified or missing.

An engine that cannot answer is never replaced by another one. The pages always show which engine answered.

## Guided paths

The page **Start here** (menu option 50) leads through real work in the bank. The paths need the simulation, because they reset the
bank and interrupt it.

| Path | What you do |
| --- | --- |
| Quick tour | post a transfer, read its evidence, do the same work on a 5250 screen |
| Banking operations | send a large transfer for approval, decide it as the second person, close the till, run the end of day, prove the books |
| Engineering | interrupt a transfer, lose an answer, meet a deadlock, restart a batch, compare with the Java code |
| IBM i specialists | post from a 5250 screen, then read the DDS, RPG, binder source and CL behind it |

To read instead of click, begin with [docs/architecture.md](docs/architecture.md).

## Where things are

| Folder | Content |
| --- | --- |
| [contracts](contracts/README.md) | the rules in words ([SPEC.md](contracts/SPEC.md)), catalogues, REST interface, scenarios with expected results |
| [web](web/README.md) | web pages and the simulation |
| [server](server/docs/operation.md) | Java server for PostgreSQL, and the [connection to an IBM i](server/docs/native-mode.md) |
| [native/ibmi](native/ibmi/README.md) | RPG, CL, DDS and Db2 sources with their build |
| [tools](tools) | checkers, generator of synthetic data, comparison of the engines |
| [evidence](evidence) | recorded results of tests, comparisons and measurements |
| [deploy](deploy) | settings of nginx, PostgreSQL and monitoring for the sandbox |

## Documents

| To use it | To understand it |
| --- | --- |
| [Set up, test, clean up](docs/setup.md) | [Architecture](docs/architecture.md) and [decisions](docs/adr/README.md) |
| [Run it on an IBM i](docs/native-operations.md) | [Accounting](docs/accounting.md) |
| [Put the demo on a public host](docs/deployment.md) | [Data model](docs/schema.md) |
| [Operate the server](server/docs/operation.md) and [watch it](docs/observability.md) | [REST interface](docs/api.md) |
| [Troubleshooting](docs/troubleshooting.md) | [Tests](docs/testing.md), [evidence](docs/evidence.md) and [benchmark](docs/benchmark.md) |
| [Limitations](docs/limitations.md) | [References](docs/references.md) for banking rules and IBM i |

[CONTRIBUTING.md](CONTRIBUTING.md) says how to change something, [SECURITY.md](SECURITY.md) how to report a weakness.

## Licence

[MIT](LICENSE). Software of others keeps its own licence, see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). IBM, IBM i, Db2 and RPG
are named only to say what the sources are written for. The project has no connection to IBM or to any bank.
