# Limitations

What is simplified, missing, unverified or accepted. Nexus400 is a sandbox with synthetic data. It has no certification, claims no
compliance, and promises neither security nor performance. The most important points come first:

- **Nothing has run on an IBM i.** The native programs were read and interpreted, never compiled.
- **The browser simulation is no database.** It proves rules and screens, nothing about locks, durability or a second user.
- **All payment systems are stand-ins.** No message leaves the sandbox.
- **Three engines agree with one contract.** That shows consistency. It does not show that the contract describes banking correctly.
- **All evidence comes from one development machine.**

[evidence.md](evidence.md) gives the status of each part, [references.md](references.md) names the official sources and where the sandbox
differs from them.

- [Banking](#banking) with [interest and loans](#interest-and-loans), [payments](#payments), [currencies](#currencies) and
  [controls](#controls)
- [Contract and scenarios](#contract-and-scenarios)
- [Engine for IBM i](#engine-for-ibm-i)
- [Java server and PostgreSQL](#java-server-and-postgresql)
- [Browser simulation and pages](#browser-simulation-and-pages)
- [Security](#security)
- [Operation](#operation)
- [Data, measurements and tests](#data-measurements-and-tests)

## Banking

- The bank has a head office and three branches, one time zone and one business day for all of them. There is no work across midnight and
  no second shift of the day.
- Customers, products, exchange rates, most fees, authorities and thresholds are invented. Official values are used where
  [references.md](references.md) names a source, and they are examples, not advice.
- Holidays are known for 2026 and 2027. After that only weekends are excluded. Dates that depend on the moon can still be moved by decree.
- Customer data is only what the sandbox needs. There is no check of identity, no document, no consent, no joint account and no power of
  attorney.
- One account of the fresh bank, `002400000002`, is still active although its last transaction was on 3 February 2025. By the rule of
  360 days it should already be inactive on the business date 30 January 2026. The next end of day corrects it.
- A term deposit has one linked account. There is no pledge, no partial withdrawal and no penalty other than the lost interest.
- No overdraft and no credit line. A fee never takes an account below zero: the monthly fee is cut to what is available.
- No regulatory report. Balance sheet and income statement follow the chart of accounts of the sandbox, not that of a regulator.
- No cards. The ATM limit is the lower of the two official ones, because the sandbox does not know the kind of card.

### Interest and loans

- Interest on deposits accrues until the next business date, also across a month or year end. A few days of the new period are therefore
  recognised in the old one.
- Whole rupiah are posted. When interest is paid at month end, the fraction that was not posted is dropped, at most half a rupiah.
- The highest interest tier that a balance reaches applies to the whole balance.
- Interest on loans becomes income when an instalment falls due, not day by day. It goes on while a loan is overdue. No impairment
  and no provision for losses is booked, and the fee for a loan is income on the first day.
- Tax on interest is decided for each account alone. The official rule adds up the deposits of a customer.
- Rounding of tax follows a secondary source. The regulation itself was not read.

### Payments

- BI-FAST, SKNBI, BI-RTGS and QRIS are one adapter that answers at once. The last digits of the destination account decide: `999` is
  rejected, `888` gives no answer, everything else is accepted. There is no message format, no signature, no queue and no network.
- Limits and fees of the systems are checked. Opening hours, cut-off times, settlement cycles and liquidity are not modelled.
- The merchant discount of QRIS is not posted.
- A journal keeps one text of its request. A bill payment keeps the reference of the bill and not the biller, an incoming payment the
  sender and not the bank or the system it came through.
- An incoming payment is entered by staff. It does not arrive from anywhere.
- The payment of tax, billers and settlement accounts is a manual journal.

### Currencies

- Cash, cards, bills and payments to other banks are in rupiah only. Accounts and exchange deals also know USD, SGD and EUR.
- A deal always has rupiah on one side. There is no forward deal and no position limit.
- The open positions are not revalued. Differences in the exchange rate stay in the position and never reach the income statement.
- Reports show each currency by itself and do not convert.

### Controls

- Risk flags mark a posting for a person to look at. They never stop it, and no report is made or sent. The threshold for cash is
  inspired by the public one and is no implementation of the duty to report.
- A second person approves by role, branch and amount. There is no absence rule, no delegation and no approval by more than one person.
- A daily limit is not given back when a transfer is reversed.
- Seals make a later change of the audit trail visible. Whoever controls the database can compute all seals again.

## Contract and scenarios

- The contract, the oracle, the engines and the interpreter come from the same team. A wrong reading of a rule can be in all of them.
  No banker and no IBM i specialist from outside has reviewed it.
- 70 scenarios are compared, one command after the other. They leave out references, clock times, messages and durations. Locks and
  competing requests have tests of their own, for the Java server only.
- The scenarios prove what they contain. Combinations that nobody wrote down are not covered.
- The engines may differ in what the contract leaves open, for example the wording of a detail or gaps in the numbers after a rollback.
  [comparable.ts](../web/e2e-server/comparable.ts) lists these differences.

## Engine for IBM i

Everything in this section is STATICALLY REVIEWED at best, and NATIVE VERIFICATION PENDING.

- Unknown: whether the sources compile and bind, how Db2 for i locks, waits and detects a deadlock, whether an interrupted job is rolled
  back as designed, authority at run time, submitted jobs and their messages, character conversion, the look of the screens, and speed.
- The checks are not made by IBM. [rpgcheck](../tools/rpgcheck/README.md#known-limits-of-the-checks) knows the part of RPG, CL, DDS and
  SQL that this project uses, and [rpgrun](../tools/rpgrun/README.md#limits) interprets the RPG with PostgreSQL in the place of Db2
  for i. CL programs, display files and authorities are read only.
- `tools/native-check.sh` leaves out `run-faults`, which lets each SQL statement fail once, because it takes long. Nobody runs it by
  itself.
- **Postings wait while the books are checked.** Db2 for i offers no snapshot across several tables, so a reconciliation holds the
  business day until it ends. On an open day every posting waits for it, and one that waits too long is refused. Run it after the
  branches have closed.
- **A changed index needs a manual step.** A build replaces programs, views and triggers, but not an index that exists. Drop the index
  before the build.
- There are no numbered migrations as on PostgreSQL. A build replaces each table in place and is meant to keep its rows. Which changes of
  a filled table Db2 for i accepts has not been seen.
- Triggers refuse changes to journals and audit records. They do not stop the owner of the tables, so the protection rests on the owner
  having no password.
- Six 5250 screens exist: menu, transfer, inquiry, approvals, payment orders and batch. Everything else is reached only through the
  procedure `NX_COMMAND`, for example to open or close a till. The labels of the screens are English only.
- A fault for a test is set for the whole installation and has no counter. Tests need a system without other users.
- Lists and their totals are read by two statements and can differ by what was posted in between. Codes that mix letters and digits
  sort in another order than on PostgreSQL.
- A program that calls `NX_COMMAND` itself must not write field names with JSON escapes. Such a payload is refused, and the answer does
  not say which field. The other engines read such a name, and the server writes it plainly before it calls.
- Only the business date of a scenario moves. Dates of the seeded accounts and contracts stay.

The server in front of the IBM i was tried without one, with stand-ins for the driver. What that leaves open is listed in
[native-mode.md](../server/docs/native-mode.md#what-was-tested-without-an-ibm-i). Its driver does not compare the name of the host with
the certificate, so it needs a trust store of its own.

## Java server and PostgreSQL

- It is a reference for comparison, not a product. It runs as one process on one database. Two servers on one database, a standby and a
  change without downtime were not tried.
- A migration goes forward only. The way back is a restored backup.
- When the connection breaks during a commit, the server cannot know the result and says so. The client has to ask for it.
- A list has one order, and few filters. Term deposits and loans have none, accounts none for the currency, virtual accounts none for
  the account, and payment orders, approvals and exceptions only one for the status. The pages show no filter that the interface lacks.
- The login of the server may post, because that is its work. Whoever steals it can post balanced journals and record batches that never
  ran. It cannot change or delete what was posted.
- PostgreSQL 17 was used. Other versions were not tried.

## Browser simulation and pages

- The simulation runs one command after the other in the memory of a tab. Its database, locks and interruptions are played, also in the
  failure lab. What the lab shows about real locks comes from recorded evidence of the server.
- The state lives in the storage of the tab. A closed tab loses it, and a new version of the application discards it. Very many postings
  fill the storage.
- Roles in the simulation let a visitor try both sides of an approval. A program in the visitor's browser protects nothing.
- The 5250 view of the web pages is drawn by the browser from the same form. It is no 5250 connection and says nothing about the display
  files of the IBM i.
- **Only Chromium 159 on Linux was used.** Firefox, Safari, Edge, real phones and screen readers were not tried. The accessibility
  checks are automatic rules and no statement of conformance.
- Date fields are those of the browser. They show the date in the format of the browser and not in the language that was chosen on the
  page.
- The texts are complete in English and Indonesian. No review by a second native speaker is recorded.
- The guided paths work with the simulation only, and their durations are estimates that nobody has timed.
- Comparing pictures is no gate in CI, because letters are drawn differently on each machine.

## Security

[SECURITY.md](../SECURITY.md) explains what the sandbox protects. In short:

- All staff share one published password. There is no change of password, no second factor and no administration of users.
- **The server does not limit attempts to sign in.** nginx in front of the pages does, for each address. The REST port has no such limit
  and speaks plain HTTP. That is why it listens on `127.0.0.1` only.
- The server cannot take back a session token. It stays valid until it expires, also after somebody has signed out.
- Slow clients can use up the workers of the REST port. A proxy has to read requests completely before it passes them on.
- The management port answers without a sign-in.
- The passwords in `.env.example` are published. Nothing encrypts the data on the disk.
- No penetration test was made. Licences and secrets are checked by tools, known weaknesses of dependencies by none.

## Operation

- Nothing was deployed. There is no public address, and how a host reads `vercel.json` is not known.
- There is no receiver for alerts, no store for logs and no tracing across services.
- The recovery test stops the database and kills the server. The loss of a disk or a machine was not tried, and no time for a recovery is
  promised.
- **The CI definitions have never run on GitHub.** Their commands were run one by one on the development machine.
- Setup on macOS and on Windows with WSL is described and was not tried.

## Data, measurements and tests

- The generated banks have a history of four months with invented traffic. Real behaviour of customers looks different.
- `large`, with a million transactions, was loaded once and took one end of day, one end of month and one start of day. Nobody worked
  with it for longer.
- The benchmark is one run of transfers on one machine that also ran the clients, on a nearly empty database. It says nothing about other
  hardware, other operations, a long history or an IBM i. See [benchmark.md](benchmark.md#limits-of-the-figures).
- Tests for locks were tried once with the lock removed, to see them fail. That is not repeated automatically.
- Each evidence file belongs to one commit. The index says when something has changed since then.
