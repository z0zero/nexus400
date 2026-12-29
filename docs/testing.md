# Testing

Three engines have to follow one contract, so the most important test is the same for all of them: 70 shared scenarios with an
expected result that none of the engines calculated. Around it, each part has tests for what a scenario cannot show, such as
requests that arrive at the same time, a killed process or a page on a small screen.

Two things are not tested at all: nothing has run on an IBM i, and no suite says how the system behaves under the load of a real
bank. [evidence.md](evidence.md) names the status of each requirement.

The last recorded results are in [evidence/tests](../evidence/tests), with date, commit, machine and command. The suites for the
contract, the static site, the pages on the server, the rule index, the table lists, the documents and the licences leave no
record there.

## Shared scenarios

A scenario is a list of commands with the bank they start from. The expected document holds everything that has to come out:
result or error of each step, journals, balances, general ledger, deposits, loans, batch runs, open items and business date. It
is compared character for character.

```sh
npm ci --prefix web
python3 tools/oracle/run.py --all --check
npm run parity --prefix web
node tools/rpgrun/cli.mjs run-scenarios
mvn --file server/pom.xml verify -Dtest=ParityCheckTest -Dit.test=ParityIT
```

The commands run the oracle, the simulation, the interpreted RPG sources and the reference engine. The oracle needs only Python
3.11 or later. The third one needs Node.js 22 and the programs of PostgreSQL 16, the last one Java 21, Maven and Docker.
[tools/parity](../tools/parity/README.md) runs the same comparison and records it as evidence.

- **It proves** that an engine gives the expected result for these cases.
- **It does not prove** that the cases are complete, nor that contract and oracle are right about banking. Commands run one after
  the other, so it says nothing about locks.

## Suites

[setup.md](setup.md) says what has to be installed. Commands start in the root of the repository unless they begin with `cd`. `npm
ci` comes first where a directory has a `package.json`.

| Suite | Command | It proves | It does not prove |
| --- | --- | --- | --- |
| Contract | `npm test --prefix tools/contracts`, `npm run validate --prefix tools/contracts` | Specification, catalogues, schemas, seed, scenarios and OpenAPI document agree with each other | That an engine follows them |
| Oracle | `cd tools/oracle && python3 -B -m unittest` | Calculations with known results. Random postings, days and tills keep the books balanced | Anything about an engine |
| Server | `mvn --file server/pom.xml verify` | Rules as unit and property tests, then every operation, right, lock and trigger on a real PostgreSQL in a container | Behaviour of Db2 for i |
| Web | `npm test --prefix web` | Rules of the simulation, components, whole pages, texts in both languages, the client of the server with prepared answers | What a browser really draws |
| Browser | `npm run e2e --prefix web` | Pages on the simulation in Chromium: on a desktop in English and on a phone in Indonesian, with accessibility rules | Other browsers, the server |
| Static site | `npm run e2e:site --prefix web` | The built site under the headers of a deployment, without a network on the second visit | A public host |
| Pages on the server | `npm run e2e:server --prefix web` | Browser, nginx, server and PostgreSQL together. Every scenario and query gives the same answer from server and simulation, apart from what [comparable.ts](../web/e2e-server/comparable.ts) names. Lost answers, ended sessions, two people at once | Several servers behind a load balancer |
| All looks | `npm run quality --prefix web` | Each inspected state and page at five widths, in both themes and languages, with zoom, print and keyboard | That a page is pleasant or easy to understand |
| Native sources | `npm ci --prefix tools/quality/sourceorbit --ignore-scripts`, `tools/native-check.sh --so tools/quality/sourceorbit/node_modules/.bin/so` | Syntax subset, names, types, SQL against the tables, binder sources, build order, calculations and scenarios by an interpreter | That it compiles, binds, locks or runs on an IBM i |
| Data generator | `cd tools/datagen && python3 -B -m unittest` | Same input gives the same bytes, the books of a generated bank follow from its journals | That real traffic has this shape |
| Rule index | `node --test 'tools/rules/*.test.mjs'`, `node tools/rules/build-index.mjs --check` | Each link from a rule to its code still leads somewhere | That the code is right |
| Evidence and parity tools | `node --test 'tools/parity/test/*.test.mjs' 'tools/evidence/test/*.test.mjs'`, `node tools/evidence/index.mjs --check` | The comparison finds differences, no evidence file was changed after it was indexed | That the machine of a run was honest |
| Table lists | `node --test 'tools/schema/*.test.mjs'`, `node tools/schema/tables.mjs --check` | [schema.md](schema.md) names the tables of both databases as the sources define them | That the descriptions are good |
| Documents | `node --test 'tools/docs/*.test.mjs'`, `node tools/docs/check.mjs` | Links, named files and status labels of the documents are right. Nothing about an IBM i is called verified | That a text is true or easy to read |
| Licences | `node --test 'tools/quality/*.test.mjs'`, `node tools/quality/licences.mjs` | Every npm package has an accepted licence | That a licence is stated correctly by its author |

The server tests and the pages on the server need Docker. The browser suites need Chromium, which this downloads once:

```sh
cd web && npx playwright install chromium
```

All looks take about half an hour. [web/README.md](../web/README.md#tests), [the quality matrix](../web/e2e/quality/README.md),
[tools/rpgrun](../tools/rpgrun/README.md) and [tools/rpgcheck](../tools/rpgcheck/README.md) describe their suites in detail.

The interpreted RPG runs on PostgreSQL and can behave differently on an IBM i. All known places stand in one list, the
[limits of the interpreter](../tools/rpgrun/README.md#limits).

No server test is skipped. The browser tests that are skipped stand in the next section.

## Browser tests that one screen leaves out

The browser suites use two screens: a desktop of 1440 pixels, light and in English, and a phone of 390 pixels, dark, with a finger and in
Indonesian. A test that fits only one of them is skipped on the other, and the report counts it as skipped. The run for all looks starts
from the desktop, so it leaves out what the desktop leaves out.

| Test | File | Not run on | Reason | Where else the behaviour is tested | What nobody tests |
| --- | --- | --- | --- | --- | --- |
| the quick tour needs no mouse | [tours.spec.ts](../web/e2e/tours.spec.ts) | phone | A phone has no function keys | The same tour with a finger, in the same file | A small window with a real keyboard, for example a tablet. The keyboard run of all looks presses Tab on every page at 390 pixels, but does not follow the tour |
| language and theme change at once and are remembered | [shell.spec.ts](../web/e2e/shell.spec.ts) | phone | The switches are in the settings dialog there, not in the header | Nowhere. The dialog is opened on the phone and nothing in it is pressed | On a phone the change of the language. On both screens the change of the theme and of the row height, which the test does not press in spite of its name, and that a choice is still there after a reload. A test would choose each value in the dialog, reload and look again. By hand this worked on both screens at commit `94c9b7d` |
| a phone can switch the panel to the true 24 by 80 screen | [shell.spec.ts](../web/e2e/shell.spec.ts) | desktop | A wide window always shows 24 by 80, so there is no switch | Every test in [terminal.spec.ts](../web/e2e/terminal.spec.ts) works on that screen | Nothing on a desktop. All looks leave out this state, so its phone screen is seen in dark Indonesian only |
| text at twice the size stays inside the page | [shell.spec.ts](../web/e2e/shell.spec.ts) | phone | The test makes the window 640 pixels wide, which is a desktop at 200 percent | Every page at 320 pixels in [widths.spec.ts](../web/e2e/widths.spec.ts), on both screens. All looks add 200 and 400 percent | Larger letters set in the system of a phone |
| large amounts and long Indonesian words fit a width of 320 pixels | [payments.spec.ts](../web/e2e/payments.spec.ts) | desktop | The test sets the width itself, so once is enough | The same forms with small amounts in [widths.spec.ts](../web/e2e/widths.spec.ts), in both languages | The largest amounts in English and on a wide screen. All looks leave them out too |
| a receipt prints as black on white without the menu and the keys | [print.spec.ts](../web/e2e/print.spec.ts) | phone | A page is laid out for the sheet and not for the screen it comes from | All looks show every page with its print styles on A4, in both languages, and look for controls, wide tables and pale text | That the printed page names the engine is checked in English only |
| the books keep every column on a portrait sheet | [print.spec.ts](../web/e2e/print.spec.ts) | phone | The same | The same | Nothing more |
| a report prints on paper without filters and buttons | [reports.spec.ts](../web/e2e/reports.spec.ts) | phone | The same | The same | Nothing more |
| the server sends the headers of the deployment | [site.check.ts](../web/e2e/site.check.ts) | phone | The answers of a server do not depend on the screen | Not needed. That the pages work under these headers is tested on both screens | Nothing more |
| the pages bring the licences of everything in them | [site.check.ts](../web/e2e/site.check.ts) | phone | The answers of a server do not depend on the screen | Not needed | Nothing more |
| every role reaches the pages of its rights and is told why the others stay closed | [roles.spec.ts](../web/e2e-server/roles.spec.ts) | phone | Rights do not depend on the width, and the test takes minutes | [RoutePermissionsIT](../server/src/test/java/io/nexus400/api/RoutePermissionsIT.java) checks the right of each route. The menu of the phone is used in most tests | The menu of the phone for roles other than those that the tests work with, and the refused pages on a phone with a server behind them |
| too many attempts have to wait | [too-many.spec.ts](../web/e2e-server/too-many.spec.ts) | desktop | nginx counts the attempts of an address, so a second run would have to wait | [http-client.test.ts](../web/test/unit/http-client.test.ts) recognises the answer | The message on a desktop. It is the same component with English words |
| the image brings the licences of the packages in the pages | [session.spec.ts](../web/e2e-server/session.spec.ts) | phone | The same | Not needed | Nothing more |
| pages of … with the keyboard | [keyboard.spec.ts](../web/e2e/quality/keyboard.spec.ts) | Indonesian, in the run for all looks | The way through a page does not depend on its language | At 1440, 390 and 320 pixels in English | Nothing more |

Three tests run on both screens and check less on the phone. The report does not show that:

- *a statement keeps its period, prints on white paper and exports the same lines* in
  [accounts.spec.ts](../web/e2e/accounts.spec.ts) ends on the phone before it prints. The rows about paper apply.
- Two tests in [terminal.spec.ts](../web/e2e/terminal.spec.ts) check the place of the cursor on the desktop only. On a phone the panel gets
  the focus and not a field, because the keyboard of the phone would cover the screen. No test checks that this is so.

No test sends a page to a printer or into a PDF file, from either screen. The tests switch a page to its print styles and look at it.

## Concurrency, interruption and recovery

These cases need a real database, so only the reference engine has them.

| Question | Test |
| --- | --- |
| 100 withdrawals at once, enough money for 10 | [ConcurrencyIT](../server/src/test/java/io/nexus400/reference/ConcurrencyIT.java), [contention.py](../tools/evidence/contention.py) |
| 50 identical requests at once | the same two |
| Transfers in opposite directions, mixed services on the same accounts | [ConcurrencyIT](../server/src/test/java/io/nexus400/reference/ConcurrencyIT.java) |
| A deadlock, a lock that nobody releases | [DeadlockIT](../server/src/test/java/io/nexus400/reference/DeadlockIT.java), [LockTimeoutIT](../server/src/test/java/io/nexus400/reference/engine/LockTimeoutIT.java) |
| A stop between debit and credit, and before the commit | [FaultIT](../server/src/test/java/io/nexus400/reference/FaultIT.java) |
| A connection that breaks while a command or a step commits | [LostConnectionIT](../server/src/test/java/io/nexus400/reference/engine/LostConnectionIT.java), [BrokenConnectionIT](../server/src/test/java/io/nexus400/reference/batch/BrokenConnectionIT.java) |
| A batch whose process is killed | [KilledProcessIT](../server/src/test/java/io/nexus400/reference/batch/KilledProcessIT.java), [recovery.py](../tools/evidence/recovery.py) |
| Database stopped and server killed while clients work | [recovery.py](../tools/evidence/recovery.py) |

The two Python programs work from outside against the server image and write [evidence/reference](../evidence/reference). They
need a clean checkout:

```sh
python3 tools/evidence/contention.py
python3 tools/evidence/recovery.py
```

The native tests ask the first, second and fifth question with real jobs on an IBM i. They are [written but have not
run](../native/ibmi/README.md#scenario-tests).

## Can the tests fail?

A green test is only worth something if it turns red when the code is wrong.

### Checks that run every time

| What is broken on purpose | Who has to notice | Where |
| --- | --- | --- |
| A balance, an amount, a side, an error code and a status in every expected document that has one | The comparison, at exactly that place | [compare.test.ts](../web/test/parity/compare.test.ts), [run.test.mjs](../tools/parity/test/run.test.mjs) |
| The expected status, balances and counts of a scenario | The runner of the oracle | [test_scenarios.py](../tools/oracle/tests/test_scenarios.py) |
| About 30 changes to a generated bank: a missing line, a changed amount, a broken chain of balances | The verifier of the data | [test_verifier.py](../tools/datagen/tests/test_verifier.py) |
| One figure for each check of the reconciliation | That check, with that difference | [recon.test.mjs](../tools/rpgrun/test/recon.test.mjs) |
| An unbalanced journal, a changed journal, an overdrawn account, written past the engine | The database | [LedgerGuardIT](../server/src/test/java/io/nexus400/reference/LedgerGuardIT.java), [PrivilegesIT](../server/src/test/java/io/nexus400/reference/schema/PrivilegesIT.java) |
| Invented series of metrics | The alert rules | [alerts.test.yml](../deploy/observability/alerts.test.yml) |

### Rules broken by hand

The same four rules were broken one at a time in each engine at commit `5deb9bf`, and the scenarios ran again. The table shows how
many of the 68 then differed. Without a change none did.

| Broken rule | Simulation | Interpreted RPG | Reference |
| --- | ---: | ---: | ---: |
| Fractions are cut off and not rounded | 31 | 31 | 31 |
| An account cannot be emptied to the last rupiah | 4 | 4 | 4 |
| A maker may approve the own request | 9 | 10 | 9 |
| A used request key accepts another payload | 3 | 3 | 3 |

The RPG programs check maker and till owner in one place, so the third change hits one scenario more there.

In the oracle 16 rules were broken in the same way, among them the day count of 365, the tax-free limit, the order of instalments
and the expiry of approvals. The scenarios noticed 15. The one that stayed unnoticed is the lower limit of zero for the monthly
fee: with the present products no account can fall below zero before the fee, so the limit never matters. Its own unit tests
noticed 9.

### Locks and guards removed by hand

Scenarios run one command after the other, so locks need tests of their own. One lock or guard at a time was taken out of the
reference engine, and 40 integration tests ran against it.

| Taken out | What failed |
| --- | --- |
| Lock on the request key | ConcurrencyIT: 50 identical requests |
| Lock on the accounts | ConcurrencyIT: 100 withdrawals, transfers in opposite directions, mixed services |
| Ascending order of the accounts | ConcurrencyIT: transfers in opposite directions, mixed services |
| Second attempt after a deadlock | DeadlockIT, both tests. One waits for the missing attempt until its limit of a minute |
| Postings hold the business day | BatchRunIT: a transfer is posted after the end of day has begun |
| Lock for a single batch | BatchRunIT: simultaneous starts, a run that a dead process left behind |
| Locks that a reset of the sandbox takes before anything else | ResetUnderLoadIT, both tests: a reset beside a batch, resets beside commands |
| A payment takes its request before the business day when the answer of the rail comes | ResetUnderLoadIT: payments and resets wait for each other |
| A query waits for the end of a reset | ResetUnderLoadIT: a query finds an empty bank |
| Balance check of a journal in the database | LedgerGuardIT: an unbalanced journal |
| Protection of posted journals in the database | LedgerGuardIT: changing and deleting a journal |

For the three rows about a reset only ResetUnderLoadIT ran. These trials are not automated. Repeat the one that fits when you change a lock.

### Try one yourself

This lets the oracle round halves to the even number. The second command ends with 1 and names the scenarios that differ. The last
one restores the file.

```sh
sed -i 's/ROUND_HALF_UP/ROUND_HALF_EVEN/g' tools/oracle/nxoracle/money.py
python3 tools/oracle/run.py --all --check
git checkout tools/oracle/nxoracle/money.py
```

## CI

[ci.yml](../.github/workflows/ci.yml) runs the suites of the table for each change, except all looks, which
[quality.yml](../.github/workflows/quality.yml) runs once a week. It also builds the images, starts the sandbox, tests the alert
rules and looks for secrets and licences. Its jobs may only read the repository and deploy nothing.

No run of these workflows on a CI host is recorded, so their status is STATICALLY REVIEWED.
