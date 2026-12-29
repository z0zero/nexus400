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

The comparison of the engines, and one rule with its text in the contract and its code in all three.

![Page Parity with a table of five engines. The calculation in Python, the simulation, the Java server and the interpreted RPG match in all scenarios. For the native IBM i it says "Native verification pending".](docs/images/parity.webp)

![Page of the rule for a cash withdrawal: the sentences of the specification, tabs for RPG, Java and TypeScript, and the beginning of the RPG procedure with the note that it has not run on an IBM i yet.](docs/images/rule.webp)

## What runs and what does not

| Part | Status |
| --- | --- |
| Simulation in the browser | LOCALLY VERIFIED: 70 of 70 shared scenarios give the expected result, [evidence](evidence/parity/simulation.json) |
| Java server with PostgreSQL | LOCALLY VERIFIED: 70 of 70 shared scenarios give the expected result, [evidence](evidence/parity/reference.json) |
| Programs for IBM i: RPG, CL, DDS and Db2 | STATICALLY REVIEWED: checked by tools, and the RPG run by an interpreter on Linux, [evidence](evidence/parity/stand-in.json). NATIVE VERIFICATION PENDING: they have never been compiled or run on an IBM i |
| Public demo | BLOCKED: nothing has been deployed, because no public host was used |

"Locally" means one development machine. [docs/evidence.md](docs/evidence.md) explains the labels and gives the status of every part,
[docs/limitations.md](docs/limitations.md) names what is simplified or missing.

An engine that cannot answer is never replaced by another one. The pages always show which engine answered.

## Problems it solves, and how to see them

The links to pages work while the simulation from the first row of [Start it](#start-it) runs. An experiment starts with the button at the bottom and
works on a copy of the bank.

| Problem | What the project does | See it yourself |
| --- | --- | --- |
| Three programs in three languages must follow the same rules | [One contract](docs/architecture.md#one-contract), three engines that share no code, and expected results from a fourth calculation in Python | [Parity](http://localhost:4300/#/parity) compares all scenarios in your browser, `npm run parity --prefix web` does it in the terminal |
| The answer to a posting is lost, and nobody knows whether the money moved | The result is stored [under the request key](docs/adr/0003-commands-with-request-keys.md), together with the journal. The same key returns it and posts nothing | [Lose a reply](http://localhost:4300/#/lab/lost-reply). On PostgreSQL the server was [killed during transfers](evidence/reference/recovery.json) |
| A batch stops in the middle | [Each step commits alone](docs/adr/0012-batch-steps-commit-alone.md) with a record of what it did. The restart skips what is done | [Stop and restart an end of day](http://localhost:4300/#/lab/restart). On PostgreSQL a test [kills the process](server/src/test/java/io/nexus400/reference/batch/KilledProcessIT.java) |
| Many withdrawals want the same money | An engine decides on a balance only [under a lock](docs/adr/0007-lock-order-and-bounded-retry.md) that it holds until commit | [100 withdrawals](http://localhost:4300/#/lab/withdrawals), in the browser one after the other. On PostgreSQL [at the same moment](evidence/reference/contention.json): 10 paid, 90 refused |
| Books must balance per branch and per currency | The engine checks [before it posts](docs/adr/0008-balanced-per-branch.md), and [the database checks again](docs/schema.md#what-protects-the-books) | [Try a journal that does not balance](http://localhost:4300/#/lab/unbalanced), then open the [trial balance](http://localhost:4300/#/ledger) as `FINANCE01` and choose a branch |
| RPG has to be checked without an IBM i | [A checker](tools/rpgcheck/README.md) reads types, names and SQL, and [an interpreter](tools/rpgrun/README.md) runs the programs on PostgreSQL | `node tools/rpgcheck/cli.mjs check` and `node tools/rpgrun/cli.mjs run-scenarios SC-001` |

The last row is **no proof for an IBM i**. No IBM compiler, no Db2 for i and none of its jobs and locks took part, and the interpreter was
written by the same team as the RPG, so both can hold the same mistake. The [limits of the interpreter](tools/rpgrun/README.md#limits) name
where a real run can differ, and [docs/native-operations.md](docs/native-operations.md) says how to find out.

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
