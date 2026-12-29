# Evidence

This page lists what the project is meant to deliver, how far each part has been checked, and where to see it. Read the status
together with its scope: a green test of the Java engine says nothing about IBM i.

**Nothing has run on an IBM i.** The RPG, CL, DDS and Db2 sources have been checked by tools and interpreted, but never compiled.

## Status labels

| Label | Meaning |
| --- | --- |
| VERIFIED | Checked in the environment that the claim is about |
| LOCALLY VERIFIED | Ran on the development machine, in the browser simulation or on the Java reference, with recorded evidence |
| STATICALLY REVIEWED | Read, checked by tools or interpreted. Never compiled or run on the real platform |
| NATIVE VERIFICATION PENDING | Needs an IBM i |
| BLOCKED | Cannot be done here. The reason is given |

No row says VERIFIED. All runs took place on one development machine, not on a public host, a bank's network or an IBM i.

The scopes are short names: **reference** is the Java engine on PostgreSQL, **simulation** the engine in the browser, **IBM i**
the native programs. [architecture.md](architecture.md#keeping-the-modes-apart) explains the classes of evidence.

## How to read the evidence column

- `SC-...` is a shared scenario. All 70 match the expected document on the [reference](../evidence/parity/reference.json), in the
  [simulation](../evidence/parity/simulation.json) and with the [interpreted RPG sources](../evidence/parity/stand-in.json). The
  [native column](../evidence/parity/native.json) is pending for all of them.
- Names ending in `IT` are server tests on a real PostgreSQL. Their result is in [server.json](../evidence/tests/server.json), and
  that of the tests in `web/test` and `web/e2e` in [web.json](../evidence/tests/web.json) and
  [browser.json](../evidence/tests/browser.json). The pages on the Java server (`web/e2e-server`) are in
  [web-server.json](../evidence/tests/web-server.json), the built demo (`site.check.ts`) is in [site.json](../evidence/tests/site.json).
- "Page" names an address in the web application, for example `#/lab`, and links to its source.
- [evidence/index.json](../evidence/index.json) lists each file with its digest. `node tools/evidence/index.mjs --check` compares
  them.

[testing.md](testing.md) says what each suite proves and what it does not. [limitations.md](limitations.md) lists what the sandbox
leaves out.

## Scope and platforms

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| One contract with shared fixtures | LOCALLY VERIFIED: contract, oracle, reference, simulation. STATICALLY REVIEWED: IBM i | [SPEC.md](../contracts/SPEC.md), [scenarios](../contracts/fixtures/scenarios), [expected documents](../contracts/fixtures/expected), [ADR 0001](adr/0001-one-contract-independent-engines.md) |
| Same fixtures, normalised comparison | LOCALLY VERIFIED: oracle, reference, simulation. NATIVE VERIFICATION PENDING: IBM i | [evidence/parity](../evidence/parity), [tools/parity](../tools/parity/README.md), page [`#/parity`](../web/src/pages/parity) |
| Bandung transfer from entry to reversal, as web form and as 5250 screen | LOCALLY VERIFIED: reference and simulation, the 5250 screen as drawn by the web application. NATIVE VERIFICATION PENDING: the 5250 program | [SC-001](../contracts/fixtures/scenarios/SC-001-bandung-transfer.json), [SC-002](../contracts/fixtures/scenarios/SC-002-bandung-transfer-5250.json), [slice.spec.ts](../web/e2e/slice.spec.ts), [bandung.spec.ts](../web/e2e-server/bandung.spec.ts), [BandungTransferIT](../server/src/test/java/io/nexus400/reference/BandungTransferIT.java), [nxtrf01.pgm](../native/ibmi/qrpglesrc/screen) |
| Static demo without a sign-in | LOCALLY VERIFIED: simulation, as built, with its headers and without a network, on a local server that follows `vercel.json`. BLOCKED: a public address, because none was used | [site.json](../evidence/tests/site.json), [site.check.ts](../web/e2e/site.check.ts), [ADR 0010](adr/0010-static-demo.md) |

## Native engine

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| Free-form RPG and SQLRPGLE for every operation | STATICALLY REVIEWED. NATIVE VERIFICATION PENDING: compile and run | [qrpglesrc](../native/ibmi/qrpglesrc), [rpg-checker.json](../evidence/tests/rpg-checker.json), [stand-in.json](../evidence/parity/stand-in.json) |
| Db2 for i tables, triggers, views and procedures | STATICALLY REVIEWED: tables, views and triggers, translated for PostgreSQL, carry the interpreted runs. NATIVE VERIFICATION PENDING: Db2 itself, its types, locks and procedures | [qsqlsrc](../native/ibmi/qsqlsrc), [schema.md](schema.md), [tools/rpgcheck](../tools/rpgcheck/README.md) |
| Modules, binder sources, service programs, activation group | STATICALLY REVIEWED. NATIVE VERIFICATION PENDING: bind | [qsrvsrc](../native/ibmi/qsrvsrc), [order.txt](../native/ibmi/build/order.txt), [ADR 0004](adr/0004-rpg-behind-one-gate.md) |
| Commitment control with journaling | STATICALLY REVIEWED: who commits and when. NATIVE VERIFICATION PENDING: journal, rollback, locks | [nxcmd](../native/ibmi/qrpglesrc/nxcmd.pgm.sqlrpgle), [nxbctl](../native/ibmi/qrpglesrc/batch/nxbctl.sqlrpgle), [spike program](../native/ibmi/qrpglesrc/spike) |
| CLLE batch with subsystem, job queue and restart | STATICALLY REVIEWED: commands and parameters, not interpreted. NATIVE VERIFICATION PENDING | [qclsrc](../native/ibmi/qclsrc), [operation](../native/ibmi/README.md) |
| 5250 screens in DDS: menu, transfer, inquiry, approvals, orders, batch | STATICALLY REVIEWED: positions, keys and fields. NATIVE VERIFICATION PENDING: display and use | [qddssrc](../native/ibmi/qddssrc), [screen programs](../native/ibmi/qrpglesrc/screen) |
| Native build in a fixed order | STATICALLY REVIEWED: order compared with the dependencies in the sources. NATIVE VERIFICATION PENDING | [build.sh](../native/ibmi/build/build.sh), [check-order.mjs](../native/ibmi/build/check-order.mjs) |
| Native tests and diagnosis | STATICALLY REVIEWED: test programs interpreted. NXTINT and NXDIAG are CL, which the tools check and do not run. NATIVE VERIFICATION PENDING | [tests](../native/ibmi/tests), [nxdiag](../native/ibmi/qclsrc/nxdiag.pgm.clle), [how to capture](../native/ibmi/evidence/README.md) |
| Connection through JTOpen, with no other engine in its place | LOCALLY VERIFIED: the adapter against a stand-in, and the refusal without an IBM i. NATIVE VERIFICATION PENDING: a real connection | [NativeModeIT](../server/src/test/java/io/nexus400/nativeibmi/NativeModeIT.java), [NativeAdapterOnPostgresStandInIT](../server/src/test/java/io/nexus400/nativeibmi/NativeAdapterOnPostgresStandInIT.java), [NativeFailureTest](../server/src/test/java/io/nexus400/nativeibmi/NativeFailureTest.java), [native.spec.ts](../web/e2e-server/native.spec.ts), [native-mode.md](../server/docs/native-mode.md) |

## Reference engine

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| Java and PostgreSQL with Compose | LOCALLY VERIFIED: reference | [compose.yaml](../compose.yaml), [e2e-server](../web/e2e-server), [recovery.json](../evidence/reference/recovery.json) |
| Migrations as a step of their own, server without ownership | LOCALLY VERIFIED: reference | [migrations](../server/src/main/resources/db/migration), [SchemaCheckIT](../server/src/test/java/io/nexus400/reference/schema/SchemaCheckIT.java), [PrivilegesIT](../server/src/test/java/io/nexus400/reference/schema/PrivilegesIT.java), [ADR 0011](adr/0011-server-without-ownership.md) |
| Health, build information, metrics | LOCALLY VERIFIED: reference | [ObservabilityIT](../server/src/test/java/io/nexus400/api/ObservabilityIT.java), [MetricsIT](../server/src/test/java/io/nexus400/api/MetricsIT.java), [observability.md](observability.md) |
| Seed and reset, in a sandbox only | LOCALLY VERIFIED: reference, simulation | [SandboxApiIT](../server/src/test/java/io/nexus400/api/SandboxApiIT.java), [SandboxOffIT](../server/src/test/java/io/nexus400/api/SandboxOffIT.java), [SandboxStartIT](../server/src/test/java/io/nexus400/reference/sandbox/SandboxStartIT.java) |
| REST interface that matches its OpenAPI document | LOCALLY VERIFIED: reference | [api.md](api.md), [nexus400.yaml](../contracts/openapi/nexus400.yaml), [CommandApiIT](../server/src/test/java/io/nexus400/api/CommandApiIT.java), [QueryApiIT](../server/src/test/java/io/nexus400/api/QueryApiIT.java), [contract.spec.ts](../web/e2e-server/contract.spec.ts) |

## Products and operations

For IBM i, every row of this table is STATICALLY REVIEWED and NATIVE VERIFICATION PENDING. [accounting.md](accounting.md) shows
the entries.

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| Customers of several branches | LOCALLY VERIFIED: reference, simulation | [SC-028](../contracts/fixtures/scenarios/SC-028-customer-files.json), [SC-047](../contracts/fixtures/scenarios/SC-047-inactive-customer.json), [SC-064](../contracts/fixtures/scenarios/SC-064-cross-branch-services.json), page [`#/customers`](../web/src/pages/customers) |
| Account life cycle, restrictions, holds | LOCALLY VERIFIED: reference, simulation | [SC-011](../contracts/fixtures/scenarios/SC-011-account-lifecycle.json), [SC-032](../contracts/fixtures/scenarios/SC-032-close-with-interest.json), [SC-037](../contracts/fixtures/scenarios/SC-037-account-service-branches.json), [AccountServicesIT](../server/src/test/java/io/nexus400/reference/AccountServicesIT.java) |
| Inactive and dormant accounts | LOCALLY VERIFIED: reference, simulation | [SC-030](../contracts/fixtures/scenarios/SC-030-inactive-account.json), [SC-049](../contracts/fixtures/scenarios/SC-049-inactivity-boundary.json), [SC-050](../contracts/fixtures/scenarios/SC-050-dormancy-boundary.json) |
| Savings and giro | LOCALLY VERIFIED: reference, simulation | [SC-012](../contracts/fixtures/scenarios/SC-012-month-end.json), [SC-028](../contracts/fixtures/scenarios/SC-028-customer-files.json), [SavingsStepsIT](../server/src/test/java/io/nexus400/reference/savings/SavingsStepsIT.java) |
| Term deposits with maturity, rollover and break | LOCALLY VERIFIED: reference, simulation | [SC-015](../contracts/fixtures/scenarios/SC-015-term-deposits.json), [SC-026](../contracts/fixtures/scenarios/SC-026-february-cycle.json), [SC-046](../contracts/fixtures/scenarios/SC-046-maturity-instruction.json), [TermDepositBatchIT](../server/src/test/java/io/nexus400/reference/deposit/TermDepositBatchIT.java) |
| Amortising loans with instalments, penalty, repayment and payoff | LOCALLY VERIFIED: reference, simulation. Annuity loans only: no collateral, no restructuring, no loan loss provision | [SC-016](../contracts/fixtures/scenarios/SC-016-loans.json), [SC-034](../contracts/fixtures/scenarios/SC-034-loan-arrears.json), [SC-038](../contracts/fixtures/scenarios/SC-038-loan-approval.json), [SC-048](../contracts/fixtures/scenarios/SC-048-instalment-order.json), [SC-053](../contracts/fixtures/scenarios/SC-053-loan-repayment-authority.json), [LoanBatchIT](../server/src/test/java/io/nexus400/reference/loan/LoanBatchIT.java) |
| Dated exchange rates, IDR, USD, SGD, EUR | LOCALLY VERIFIED: reference, simulation. Synthetic rates, no market feed | [SC-017](../contracts/fixtures/scenarios/SC-017-foreign-exchange.json), [SC-033](../contracts/fixtures/scenarios/SC-033-fx-rate-age.json), [SC-044](../contracts/fixtures/scenarios/SC-044-fx-rate-maintenance.json), page [`#/fx`](../web/src/pages/fx) |
| Limits and fees | LOCALLY VERIFIED: reference, simulation | [SC-010](../contracts/fixtures/scenarios/SC-010-channel-limits.json), [SC-018](../contracts/fixtures/scenarios/SC-018-payments-and-payroll.json), [SC-036](../contracts/fixtures/scenarios/SC-036-service-channels.json), [SC-052](../contracts/fixtures/scenarios/SC-052-parameter-range-and-risk.json) |
| Interest and tax | LOCALLY VERIFIED: reference, simulation. One simplified tax rule | [SC-012](../contracts/fixtures/scenarios/SC-012-month-end.json), [SC-024](../contracts/fixtures/scenarios/SC-024-tax-parameter.json), [SC-032](../contracts/fixtures/scenarios/SC-032-close-with-interest.json), [SC-068](../contracts/fixtures/scenarios/SC-068-accrual-before-the-seed.json), [SC-069](../contracts/fixtures/scenarios/SC-069-exact-money-rules.json), [references.md](references.md) |
| Holiday calendar | LOCALLY VERIFIED: reference, simulation. Only the listed years have holidays | [SC-029](../contracts/fixtures/scenarios/SC-029-holiday-calendar.json), [SC-065](../contracts/fixtures/scenarios/SC-065-weekend-after-calendar.json) |
| Teller cash, deposits and withdrawals | LOCALLY VERIFIED: reference, simulation | [SC-009](../contracts/fixtures/scenarios/SC-009-cash-cycle.json), [SC-039](../contracts/fixtures/scenarios/SC-039-till-authority.json), [SC-040](../contracts/fixtures/scenarios/SC-040-till-supervision.json), [SC-054](../contracts/fixtures/scenarios/SC-054-till-difference-day.json), page [`#/till`](../web/src/pages/till) |
| Transfers, inside a branch and between branches | LOCALLY VERIFIED: reference, simulation | [SC-001](../contracts/fixtures/scenarios/SC-001-bandung-transfer.json), [SC-003](../contracts/fixtures/scenarios/SC-003-cross-branch-transfer.json) |
| Virtual accounts, bills, payroll | LOCALLY VERIFIED: reference, simulation | [SC-018](../contracts/fixtures/scenarios/SC-018-payments-and-payroll.json), [SC-045](../contracts/fixtures/scenarios/SC-045-virtual-accounts.json), [SC-056](../contracts/fixtures/scenarios/SC-056-payment-reversal-date.json), [PayrollIT](../server/src/test/java/io/nexus400/reference/payment/PayrollIT.java) |
| ATM, mobile and web as synthetic channels | LOCALLY VERIFIED: reference, simulation. Partly covered: they are channels with rights and limits. There is no card, no ATM protocol and no application for customers | [SC-010](../contracts/fixtures/scenarios/SC-010-channel-limits.json), [SC-036](../contracts/fixtures/scenarios/SC-036-service-channels.json), [channels.json](../contracts/catalog/channels.json) |
| BI-FAST, SKNBI, RTGS and QRIS as synthetic adapters | LOCALLY VERIFIED: reference, simulation. Partly covered: ranges, fees, acceptance, rejection and silence. No message format, no signature, no network | [SC-018](../contracts/fixtures/scenarios/SC-018-payments-and-payroll.json), [SC-019](../contracts/fixtures/scenarios/SC-019-outgoing-rails.json), [SC-041](../contracts/fixtures/scenarios/SC-041-order-maker.json), [SC-058](../contracts/fixtures/scenarios/SC-058-order-without-answer.json), [SC-059](../contracts/fixtures/scenarios/SC-059-order-swept-at-end-of-day.json), [RailIT](../server/src/test/java/io/nexus400/reference/rail/RailIT.java) |
| Incoming payments and suspense | LOCALLY VERIFIED: reference, simulation | [SC-020](../contracts/fixtures/scenarios/SC-020-incoming-and-suspense.json), [SC-060](../contracts/fixtures/scenarios/SC-060-closing-and-suspense-authority.json), [SuspenseIT](../server/src/test/java/io/nexus400/reference/suspense/SuspenseIT.java) |

## Roles and control

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| Ten staff roles with least privilege, enforced on the server | LOCALLY VERIFIED: reference. In the simulation the roles only demonstrate, because the page runs on the visitor's machine | [roles.json](../contracts/catalog/roles.json), [RoutePermissionsIT](../server/src/test/java/io/nexus400/api/RoutePermissionsIT.java), [roles.spec.ts](../web/e2e-server/roles.spec.ts), [SC-022](../contracts/fixtures/scenarios/SC-022-validation-matrix.json), [SC-063](../contracts/fixtures/scenarios/SC-063-approver-roles.json) |
| Maker and checker, no self-approval | LOCALLY VERIFIED: reference, simulation. STATICALLY REVIEWED: IBM i | [SC-007](../contracts/fixtures/scenarios/SC-007-approval-controls.json), [SC-008](../contracts/fixtures/scenarios/SC-008-manual-gl-journal.json), [SC-063](../contracts/fixtures/scenarios/SC-063-approver-roles.json), [ApprovalIT](../server/src/test/java/io/nexus400/reference/ApprovalIT.java), [approval.spec.ts](../web/e2e-server/approval.spec.ts) |
| Risk flags | LOCALLY VERIFIED: reference, simulation. Five simple rules, no screening against lists | [SC-021](../contracts/fixtures/scenarios/SC-021-risk-flags.json), [SC-066](../contracts/fixtures/scenarios/SC-066-risk-in-rupiah-only.json), [SC-070](../contracts/fixtures/scenarios/SC-070-flag-in-a-batch.json), [RiskRulesIT](../server/src/test/java/io/nexus400/reference/RiskRulesIT.java), page [`#/risk`](../web/src/pages/risk) |
| Entries that nobody changes, corrections by reversal | LOCALLY VERIFIED: reference, against the login of the server. NATIVE VERIFICATION PENDING: the triggers of Db2 for i | [LedgerGuardIT](../server/src/test/java/io/nexus400/reference/LedgerGuardIT.java), [PrivilegesIT](../server/src/test/java/io/nexus400/reference/schema/PrivilegesIT.java), [SC-025](../contracts/fixtures/scenarios/SC-025-reversal-rules.json), [SC-042](../contracts/fixtures/scenarios/SC-042-manual-journal-reversal.json), [schema.md](schema.md#what-protects-the-books) |
| Append-only audit with seals | LOCALLY VERIFIED: reference, simulation. The seal finds a change. It does not stop an administrator who computes all seals again | [AuditIT](../server/src/test/java/io/nexus400/reference/AuditIT.java), page [`#/audit`](../web/src/pages/audit) |
| General ledger and manual journals | LOCALLY VERIFIED: reference, simulation | [SC-008](../contracts/fixtures/scenarios/SC-008-manual-gl-journal.json), [SC-043](../contracts/fixtures/scenarios/SC-043-settlement-journals.json), [SC-055](../contracts/fixtures/scenarios/SC-055-vault-in-manual-journals.json), page [`#/ledger`](../web/src/pages/ledger) |
| Statements and financial reports | LOCALLY VERIFIED: reference, simulation. Trial balance, balance sheet, income statement, cash, branch and ageing. No regulatory report | [FinanceReportApiIT](../server/src/test/java/io/nexus400/api/FinanceReportApiIT.java), [AccountApiIT](../server/src/test/java/io/nexus400/api/account/AccountApiIT.java), [exports.spec.ts](../web/e2e-server/exports.spec.ts), [reports.spec.ts](../web/e2e/reports.spec.ts), page [`#/reports`](../web/src/pages/reports) |
| Reconciliation with exceptions, suspense | LOCALLY VERIFIED: reference, simulation | [ReconciliationIT](../server/src/test/java/io/nexus400/reference/ReconciliationIT.java), [ExceptionResolveIT](../server/src/test/java/io/nexus400/reference/recon/ExceptionResolveIT.java), page [`#/reconciliation`](../web/src/pages/reconciliation) |
| Balancing of tills, vault and branches | LOCALLY VERIFIED: reference, simulation | [SC-009](../contracts/fixtures/scenarios/SC-009-cash-cycle.json), [SC-039](../contracts/fixtures/scenarios/SC-039-till-authority.json), [SC-055](../contracts/fixtures/scenarios/SC-055-vault-in-manual-journals.json), [TillIT](../server/src/test/java/io/nexus400/reference/TillIT.java), [CashIT](../server/src/test/java/io/nexus400/reference/CashIT.java) |
| Start of day, end of day, month and year, with restart | LOCALLY VERIFIED: reference, simulation. NATIVE VERIFICATION PENDING: jobs and locks of IBM i | [SC-012](../contracts/fixtures/scenarios/SC-012-month-end.json), [SC-014](../contracts/fixtures/scenarios/SC-014-batch-restart.json), [SC-023](../contracts/fixtures/scenarios/SC-023-year-end.json), [SC-027](../contracts/fixtures/scenarios/SC-027-period-restart.json), [KilledProcessIT](../server/src/test/java/io/nexus400/reference/batch/KilledProcessIT.java), [recovery.json](../evidence/reference/recovery.json) |

## Integrity and concurrency

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| Fixed precision, one rounding rule | LOCALLY VERIFIED: oracle, reference, simulation. STATICALLY REVIEWED: RPG, by the calculation vectors | [ADR 0006](adr/0006-fixed-precision-money.md), [vectors.json](../tools/rules/vectors.json), [SC-017](../contracts/fixtures/scenarios/SC-017-foreign-exchange.json) |
| Balanced per currency and per branch, unbalanced journals refused | LOCALLY VERIFIED: reference, also when the engine is bypassed. Simulation: by the engine | [SC-008](../contracts/fixtures/scenarios/SC-008-manual-gl-journal.json), [LedgerGuardIT](../server/src/test/java/io/nexus400/reference/LedgerGuardIT.java), [JournalBalancePropertyTest](../server/src/test/java/io/nexus400/reference/ledger/JournalBalancePropertyTest.java), [properties.test.ts](../web/test/engine/properties.test.ts) |
| All or nothing, interruption between debit and credit | LOCALLY VERIFIED: reference, simulation. NATIVE VERIFICATION PENDING: test NXTINT ends a real job | [SC-057](../contracts/fixtures/scenarios/SC-057-fault-and-retry.json), [FaultIT](../server/src/test/java/io/nexus400/reference/FaultIT.java), page [`#/lab`](../web/src/pages/lab), [nxtint](../native/ibmi/qclsrc/nxtint.pgm.clle) |
| 100 withdrawals of 100,000 against 1,000,000 give 10 successes | LOCALLY VERIFIED: reference with simultaneous requests, simulation one after the other. NATIVE VERIFICATION PENDING | [contention.json](../evidence/reference/contention.json), [ConcurrencyIT](../server/src/test/java/io/nexus400/reference/ConcurrencyIT.java), [SC-004](../contracts/fixtures/scenarios/SC-004-repeated-withdrawals.json) |
| 50 identical requests give one posting | LOCALLY VERIFIED: reference with simultaneous requests, simulation one after the other. NATIVE VERIFICATION PENDING | [contention.json](../evidence/reference/contention.json), [ConcurrencyIT](../server/src/test/java/io/nexus400/reference/ConcurrencyIT.java), [SC-005](../contracts/fixtures/scenarios/SC-005-identical-requests.json) |
| Changed payload under a used key is refused | LOCALLY VERIFIED: reference, simulation | [contention.json](../evidence/reference/contention.json), [IdempotencyIT](../server/src/test/java/io/nexus400/reference/IdempotencyIT.java), [SC-006](../contracts/fixtures/scenarios/SC-006-request-key-rules.json) |
| Bounded recovery from deadlocks and lock timeouts | LOCALLY VERIFIED: reference. The simulation has no locks, its lab shows a model. NATIVE VERIFICATION PENDING | [DeadlockIT](../server/src/test/java/io/nexus400/reference/DeadlockIT.java), [LockTimeoutIT](../server/src/test/java/io/nexus400/reference/engine/LockTimeoutIT.java), [ADR 0007](adr/0007-lock-order-and-bounded-retry.md) |
| A repeated interest batch posts nothing twice | LOCALLY VERIFIED: reference, simulation | [SC-013](../contracts/fixtures/scenarios/SC-013-repeated-interest-batch.json), [InterestBatchIT](../server/src/test/java/io/nexus400/reference/batch/InterestBatchIT.java) |
| Refused self-approval | LOCALLY VERIFIED: reference, simulation | [SC-007](../contracts/fixtures/scenarios/SC-007-approval-controls.json), [ApprovalIT](../server/src/test/java/io/nexus400/reference/ApprovalIT.java) |
| Reversal, once and with its own journal | LOCALLY VERIFIED: reference, simulation | [SC-001](../contracts/fixtures/scenarios/SC-001-bandung-transfer.json), [SC-025](../contracts/fixtures/scenarios/SC-025-reversal-rules.json), [ConcurrencyIT](../server/src/test/java/io/nexus400/reference/ConcurrencyIT.java) |
| Actual recovery: database stopped, server killed, batches killed | LOCALLY VERIFIED: reference. The file holds environment, command and every check. Loss of a disk or a machine was not tried | [recovery.json](../evidence/reference/recovery.json), [method](../tools/evidence/README.md) |

## Data

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| Profile of 100 customers, 150 accounts, 1,000 transactions | LOCALLY VERIFIED: generated twice with equal bytes, verified, loaded into PostgreSQL, reconciled | [demo.json](../evidence/data/demo.json) |
| Profile of 1,000, 1,500 and 10,000 | LOCALLY VERIFIED: the same | [small.json](../evidence/data/small.json) |
| Profile of 10,000, 15,000 and 100,000 | LOCALLY VERIFIED: the same | [medium.json](../evidence/data/medium.json) |
| Profile of 100,000, 150,000 and 1,000,000 | LOCALLY VERIFIED: the same, with its end of day, end of month and start of day | [large.json](../evidence/data/large.json) |
| Stress profile of any size | LOCALLY VERIFIED: the same, for one size of 20,000 customers, 30,000 accounts and 300,000 transactions | [stress.json](../evidence/data/stress.json), [tools/datagen](../tools/datagen/README.md) |
| Loading into Db2 for i | STATICALLY REVIEWED: mapping compared with the table sources. NATIVE VERIFICATION PENDING | [tools/datagen](../tools/datagen/README.md), [data.json](../evidence/tests/data.json) |

## Experience

The same pages also work with the server. The recorded run in [web-server.json](../evidence/tests/web-server.json) uses them there for
a transfer from entry to reversal, approvals, a month end, lost answers, sessions and the pages of every role. Two pages do not depend
on the server: the failure lab always breaks a copy of the simulation in the browser, and the guided paths are offered in the
simulation only, because they reset the bank.

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| Transaction inspector and posting timeline | LOCALLY VERIFIED: simulation | page [`#/journal`](../web/src/pages/journal), [states.spec.ts](../web/e2e/states.spec.ts), [posting.test.ts](../web/test/unit/posting.test.ts) |
| Activity monitor | LOCALLY VERIFIED: simulation | page [`#/activity`](../web/src/pages/batch), [activity.spec.ts](../web/e2e/activity.spec.ts) |
| General ledger pages | LOCALLY VERIFIED: simulation | page [`#/ledger`](../web/src/pages/ledger), [ledger.spec.ts](../web/e2e/ledger.spec.ts) |
| Architecture page with the decision records | LOCALLY VERIFIED: simulation | page [`#/architecture`](../web/src/pages/architecture), [rules.spec.ts](../web/e2e/rules.spec.ts) |
| Rule explorer with the source of each rule in all three engines | LOCALLY VERIFIED: simulation. Every link is resolved when the index is built | page [`#/rules`](../web/src/pages/rules), [tools/rules](../tools/rules/README.md) |
| Parity dashboard | LOCALLY VERIFIED: simulation | page [`#/parity`](../web/src/pages/parity), [parity.spec.ts](../web/e2e/parity.spec.ts) |
| Batch monitor | LOCALLY VERIFIED: simulation | page [`#/batch`](../web/src/pages/batch), [batch.spec.ts](../web/e2e/batch.spec.ts) |
| Failure lab | LOCALLY VERIFIED: simulation. The deadlock experiment is a model, and the page says so | page [`#/lab`](../web/src/pages/lab), [lab.spec.ts](../web/e2e/lab.spec.ts) |
| Guided paths of 2, 5, 10 to 15 and 15 to 30 minutes | LOCALLY VERIFIED: simulation, from start to end. The minutes are calculated from words, clicks and fields. Nobody was timed | page [`#/tours`](../web/src/pages/tours), [tours.spec.ts](../web/e2e/tours.spec.ts), [tours.test.tsx](../web/test/unit/tours.test.tsx) |

## Languages and accessibility

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| English and Indonesian | LOCALLY VERIFIED: complete, same placeholders, both shown in every layout. No review by a native speaker is recorded | [i18n.test.ts](../web/test/unit/i18n.test.ts), [browser-quality.json](../evidence/quality/browser-quality.json) |
| Work with the keyboard | LOCALLY VERIFIED: every page is walked with Tab, in English, and one guided path is done without a mouse | [keyboard.spec.ts](../web/e2e/quality/keyboard.spec.ts), [tours.spec.ts](../web/e2e/tours.spec.ts) |
| 320 and 390 pixels, tablet and desktop, both themes | LOCALLY VERIFIED: simulation in Chromium. Other browsers and real devices were not used | [browser-quality.json](../evidence/quality/browser-quality.json), [what is checked](../web/e2e/quality/README.md) |
| Accessibility | LOCALLY VERIFIED: automatic rules, zoom, text spacing, reduced motion, forced colours. This is no statement of conformance. No session with a screen reader is recorded | [browser-quality.json](../evidence/quality/browser-quality.json), [what is checked](../web/e2e/quality/README.md) |

## Tests and CI

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| Unit, property and integration tests | LOCALLY VERIFIED: oracle, reference, simulation | [evidence/tests](../evidence/tests), [testing.md](testing.md) |
| Browser, visual and accessibility tests | LOCALLY VERIFIED: simulation. Few pictures are compared, only on the machine that made them, and that comparison leaves no record here | [browser.json](../evidence/tests/browser.json), [browser-quality.json](../evidence/quality/browser-quality.json) |
| CI | STATICALLY REVIEWED: the workflows call the commands of [testing.md](testing.md). No run on a CI host is recorded | [ci.yml](../.github/workflows/ci.yml), [quality.yml](../.github/workflows/quality.yml) |
| Observability | LOCALLY VERIFIED: reference | [observability.md](observability.md), [alerts.test.yml](../deploy/observability/alerts.test.yml), [ObservabilityIT](../server/src/test/java/io/nexus400/api/ObservabilityIT.java) |
| Benchmark | LOCALLY VERIFIED: reference, internal transfers, one run on one machine | [benchmark.md](benchmark.md) |
| Independent review | BLOCKED: it needs people who had no part in the project. None is recorded | none |

## Documentation

| Requirement | Status and scope | Evidence |
| --- | --- | --- |
| Architecture, data model, interface and accounting explained | LOCALLY VERIFIED: commands and examples ran, table lists are compared with the sources | [architecture.md](architecture.md), [schema.md](schema.md), [api.md](api.md), [accounting.md](accounting.md), [tools/schema](../tools/schema) |
| Decisions with their reasons | STATICALLY REVIEWED: compared with the code | [adr](adr/README.md) |
| Instructions for IBM i | STATICALLY REVIEWED. NATIVE VERIFICATION PENDING | [native/ibmi/README.md](../native/ibmi/README.md), [native-mode.md](../server/docs/native-mode.md) |
