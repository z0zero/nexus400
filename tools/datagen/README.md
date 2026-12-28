# Synthetic bank data

A deterministic generator for complete Nexus400 banks: four months of history with balanced books, ready for the next batch. It
serves demonstrations, load tests, and benchmarks. All persons, companies, and payments are invented.

Python 3.11 or later, standard library only. The reference data come from `contracts/`, so the generator knows no product, limit,
or role of its own.

| Command | Purpose |
| --- | --- |
| `generate.py` | Writes one CSV file per table and `manifest.json` |
| `verify.py` | Replays the files and checks 31 groups of rules, without a database and without code of the generator |
| `load_postgres.py` | Loads the files into the sandbox of the reference server and validates the result |
| `prepare_db2i.py`, `jdbc/LoadPlan.java` | Load into the native engine. **NATIVE VERIFICATION PENDING** |
| `trial.py` | Runs all steps for one profile in a throwaway environment and measures them |

## Quick start

```
cd tools/datagen
python3 generate.py small                       # writes out/small, which git ignores
python3 verify.py out/small
export PGPASSWORD=...
python3 load_postgres.py out/small --database nexus400_sandbox --host 127.0.0.1 --port 5432 --username nexus400 --replace
```

`nexus400` is the owner of the tables, not the login of the running server, and `PGPASSWORD` is its password. `--replace` is needed
because the server seeds its sandbox when it starts for the first time. Stop the server before the load and start it again
afterwards. It keeps the loaded bank.

## Profiles

| Profile | Customers | Accounts | Financial transactions | Technical journals | Journal lines | Rows in all files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| demo | 100 | 150 | 1,000 | 2,671 | 10,286 | 27,525 |
| small | 1,000 | 1,500 | 10,000 | 10,349 | 69,242 | 139,262 |
| medium | 10,000 | 15,000 | 100,000 | 82,431 | 651,056 | 1,213,705 |
| large | 100,000 | 150,000 | 1,000,000 | 804,107 | 6,459,531 | 11,938,469 |
| stress | `--customers` | `--accounts` | `--transactions` | follows | follows | follows |

- **A financial transaction** is a journal whose code is `customerInitiated` in `contracts/catalog/txn-codes.json`: deposits,
  withdrawals, transfers, payments, payroll, deposits placed, loans paid, and so on. A payroll with 160 lines counts once.
- **Technical journals** come on top: opening position, tills, rail settlements, reversals, manual and batch journals.
- **The core seed is included.** Its 12 customers and 17 accounts count in every profile. Their balances, statuses, and products on
  the open date are exactly those of `contracts/fixtures/seed-core.json`, so scripts and tests written for the seed keep working.
  Generated traffic leaves them alone. Journal numbers differ from the seed, because the history before it is numbered as well.

`large` and `stress` say how much disk they need and start only with `--yes`. `stress` accepts any size within these bounds: at
least 60 customers, 1.3 to 5 accounts per customer, at least 6 transactions per account.

```
python3 generate.py stress --customers 200000 --accounts 300000 --transactions 5000000 --yes --out /data/stress
```

Other options: `--seed` for another bank of the same size (default 400), `--open-tills` to leave the tills of the open date open,
`--replace` to overwrite an earlier data set, `--contracts` for another contract folder.

## What a data set contains

`columns.json` lists every file with its columns, types, key, and row order. An empty field is null. Times are bank local time
(Asia/Jakarta). `manifest.json` holds the parameters, the digests of the contract files used, row counts, counts per transaction
code, control totals per currency and per GL code, the last number of each sequence, and size and SHA-256 of every file.

- **Calendar.** The opening position is 30 September 2025. 84 business dates follow, from 1 October 2025 to 30 January 2026, the date
  of the core seed. Weekends and holidays have no journals. The last date is open, its start of day has run, and its tills are closed.
  The end of day for 30 January is the next batch.
- **Every batch of the history ran**: 83 ends of day, three ends of month, and one end of year, with steps, reconciliations, and GL
  snapshots.
- **Shape of the traffic.** In `medium`, one percent of the accounts takes part in about a quarter of the traffic, and the busiest
  date has 2,009 transactions and the quietest 918. Salaries arrive on the 25th or the last business date before it, and spending rises
  on the days that follow and at month end.
- **Every feature occurs in every profile**: all 17 customer transaction codes, fees, holds, restrictions, inactive, dormant, and
  closed accounts, term deposits with all three instructions, breaks, loans with late and early payment, FX deals in USD and EUR (in
  SGD from `small` on), rejected and doubtful rail orders, suspense items, reversals, till differences, all five risk rules, and
  approvals in every status.
- **Names and contacts** cannot belong to anybody. A person is called by two words for plants and landscape with the marker `SYN` and a
  number (`Rotan Basalt SYN1000008`), a company starts with `Contoh` ("example"). E-mail addresses use the reserved domain
  `example.invalid`, and phone numbers are `SYN-` with the customer number, as in the core seed.

Deliberately left out:

- `audit_log`, `audit_seal`, `idempotency_record`: only the engine writes them. A generated trail would claim commands that never ran.
- `interest_accrual` before the last capitalisation: rows start on 2 January 2026. Older accruals are visible in their journals.
- `channel_usage` of past dates: only the open date matters for limits.

## Same input, same bytes

The same profile and seed value give byte-identical files on every machine and on every Python from 3.11 on. Random numbers come
only from `random.Random.random()`, seeded per purpose with SHA-256. Amounts are integers, and no result depends on hashing, locale,
time zone, or clock. The tests compare every installed Python version in two environments, and `trial.py` compares two complete runs.

SHA-256 of `manifest.json` for seed value 400, which covers the digests of all files:

| Profile | SHA-256 |
| --- | --- |
| demo | `f70b7112849a952699f51ab0c3d1d0fd12ab70cd82ec3f80e7d8421a2414a1f4` |
| small | `5d094213a4a1704399b96df498dd3a34f68e7a3bd964f28218143a5e41b6cbc0` |
| medium | `0fdf1d97e2dce3be0462af721a1d77c29654dcef852e202346d91576218f1060` |
| large | `07170dcdd1ad2730448c735b4698367b99ee5e28cb13c14ec1bc900417f1965e` |

A change of the contract files changes these values.

## Verification

`verify.py` knows only `contracts/`, `columns.json`, and the files. It replays all journals in order and recomputes what must follow
from them: inter-branch lines, balance chain, fees, limits, authority and second person, every batch journal to the last rupiah,
accruals, tax, instalment plans, penalties, dormancy, risk flags, reconciliation after each batch, snapshots, and the closing state of
all tables. It then compares the totals with the manifest. The exit code is 1 when anything differs. Files are read as a stream.

The second check runs on the loaded database: `sql/validate.sql` holds 18 statements on the read views of
`contracts/read-views.json`, in SQL that PostgreSQL and Db2 for i share.

```
python3 -m unittest                             # from tools/datagen, 15 to 30 seconds
```

The tests cover determinism, exact sizes, all invariants on `demo`, `small`, and other shapes, about 30 deliberate changes to a data
set (a changed amount, a missing line, a broken balance chain, and others) that the verifier must find, the guards of the loaders,
and the next batches: the oracle of `tools/oracle` loads `demo` and `small`, closes 30 January with its month, and opens 2 February.
The test of the Db2 mapping needs `native/ibmi/qsqlsrc`. When it lies elsewhere, name it in `NEXUS_NATIVE_DDL`.

The next batches also ran on the reference server itself, on 28 December 2026 with the server of `feat/reference-engine` at commit
`ba9bc4c`. After `EOD`, `EOM`, and `SOD` all balances of `demo` and `small` and all 229 and 2,194 new journals were equal to those of
the oracle, line for line. On `medium` the three batches completed and `RECONCILE` passed, without a comparison with the oracle. On
`large` they have not been run.

## Loading into PostgreSQL

`load_postgres.py` needs `psql`. Without a local one, use `--psql "docker exec -i CONTAINER psql"`.

It refuses to start unless all of this holds:

- `--database` names the database, and the connection leads there.
- The database is marked as a sandbox: its name contains the word `sandbox`, or its comment contains `Nexus400 sandbox`. The
  migrations of a sandbox write this comment. Without it `sandbox_truncate()` refuses to empty the tables.
- More than 10,000 transactions need `--allow-large`.
- No other session uses the database, and no server is seeding it.
- The live schema fits `mapping/postgresql.json`. Every difference is named, for example
  `customer.telephone is new: map it or list it under not_loaded`.
- The files fit the digests in the manifest.
- The database is empty, or `--replace` allows removing its bank.

**Protection stays on.** The rows go in with `COPY`, which fires all triggers and checks all constraints. The loader never disables
anything, refuses to start when a trigger or constraint is off, and compares the list again before it commits. Active during the load:

| Protection | Effect |
| --- | --- |
| `journal_line_admission` | A line is accepted only in the transaction that wrote its journal, and none beyond the number in the journal |
| `journal_balanced` | Every journal has its number of lines and balances per branch and currency, checked before the commit |
| 8 append-only triggers | Update, delete, and truncate are refused on journals, lines, audit log, and seals |
| `batch_run_history`, `batch_step_history` | What a batch completed is not changed |
| Constraints | 117 checks, 68 foreign keys, 43 primary keys, 12 unique keys (as of migration V9) |

There is one exception, and it belongs to the server: with `--replace`, `sandbox_truncate()` empties the tables. It switches the four
truncate triggers off and on again inside the same transaction, before the first row is loaded.

The whole load is one transaction. It is committed only after the row counts, the control totals, and `sql/validate.sql` fit. Any
error leaves the database as it was. `--check-only` tests database and mapping, `--validate-only` repeats the validation of a loaded
data set. It fits until somebody posts.

**Signing in.** The CSV files hold no passwords. With `--replace` the staff keep the password hash of the replaced bank. An empty
database needs `--password-hash` with a BCrypt hash, otherwise nobody can sign in.

A new column needs one entry in the mapping file: under `rename` when it has another name than in `columns.json`, under `not_loaded`
with the reason when the data set has no value for it.

## Loading into Db2 for i

**NATIVE VERIFICATION PENDING.** No IBM i was available. The mapping was compared with the DDL sources in `native/ibmi/qsqlsrc`. The
JDBC loader was run against PostgreSQL and gave the same rows as `COPY`, but never against Db2 for i.

The loader uses batched JDBC inserts and not `CPYFRMIMPF`, because the header of a journal must be there before its lines, both
belong in one transaction, and `reference` and `closed_on` are derived.

1. Build a sandbox with `native/ibmi/build/build.sh build`. It creates data area `NXFAULT`, which marks a sandbox.
2. Empty the schema and load the catalogue only. These are the steps of `NXRESET` without the core seed, which is part of the data set.
   `reset.sql` must find the append-only triggers disabled. Enable them again at once, also after an error.

   ```
   CHGPFTRG FILE(NXDATA/JOURNAL)    TRG(*ALL) STATE(*DISABLED)
   CHGPFTRG FILE(NXDATA/JRNLINE)    TRG(*ALL) STATE(*DISABLED)
   CHGPFTRG FILE(NXDATA/AUDIT_LOG)  TRG(*ALL) STATE(*DISABLED)
   CHGPFTRG FILE(NXDATA/AUDIT_SEAL) TRG(*ALL) STATE(*DISABLED)
   RUNSQLSTM SRCSTMF('/path/native/ibmi/qsqlsrc/reset.sql') COMMIT(*CHG) NAMING(*SQL)
             DATFMT(*ISO) DFTRDBCOL(NXDATA) DECMPT(*PERIOD) ERRLVL(20)
   CHGPFTRG FILE(NXDATA/JOURNAL)    TRG(*ALL) STATE(*ENABLED)
   CHGPFTRG FILE(NXDATA/JRNLINE)    TRG(*ALL) STATE(*ENABLED)
   CHGPFTRG FILE(NXDATA/AUDIT_LOG)  TRG(*ALL) STATE(*ENABLED)
   CHGPFTRG FILE(NXDATA/AUDIT_SEAL) TRG(*ALL) STATE(*ENABLED)
   RUNSQLSTM SRCSTMF('/path/native/ibmi/qsqlsrc/seed-catalog.sql') COMMIT(*CHG) NAMING(*SQL)
             DATFMT(*ISO) DFTRDBCOL(NXDATA) DECMPT(*PERIOD) ERRLVL(20)
   ```

3. On any machine with Java 21 or later and the JTOpen driver, as a user who may insert into the tables:

   ```
   python3 prepare_db2i.py out/small
   export NEXUS_LOAD_PASSWORD=...
   java -Djdbc.drivers=com.ibm.as400.access.AS400JDBCDriver -cp jt400-10.4.jar jdbc/LoadPlan.java \
        --plan=out/small/load-db2i.plan --schema=NXDATA --user=NXLOAD \
        "--url=jdbc:as400://HOST;naming=sql;date format=iso;time format=iso;prompt=false;secure=true"
   ```

`prepare_db2i.py` refuses when the DDL sources and `mapping/db2i.json` differ. `LoadPlan.java` refuses without `NXFAULT`, with a disabled
trigger or constraint, into a schema that holds a bank, without the catalogue, and above 10,000 transactions without `--allow-large`.
`JRNLADMIT` and `JRNLCHECK` check every line during the load. The loader commits after 1,000 journals with all their lines, writes the
business day last, and then runs the same validation. An interrupted load has no business day, so no command can run on it: repeat
from step 2.

## Measurements

Measured on 28 December 2026 on a virtual machine with 4 CPUs (Intel Xeon, 2.10 GHz), 15 GB of memory, and no swap, under Linux 6.18
with Python 3.13 and Java 21. PostgreSQL 17.12 ran in a container with 2 GB of memory and default settings. The schema came from the
migrations of the server, which are the same at the commits `deeaec8` (first trial) and `ba9bc4c` (second trial).

**The times are not a benchmark.** Other builds and tests ran on the machine at the same time, with a load average between 4 and 13.
`demo`, `small`, and `medium` ran twice, and the table gives both values where they differ. `large` ran once.

| | demo | small | medium | large |
| --- | ---: | ---: | ---: | ---: |
| Generate, fastest and slowest run | 0.3 to 0.5 s | 0.7 to 1.1 s | 6.9 to 9.8 s | 80.1 to 89.6 s |
| Peak memory of the generator | 25 MiB | 28 MiB | 54 MiB | 277 MiB |
| CSV files | 1.8 MB | 9.4 MB | 85 MB | 849 MB |
| Verify the files | 0.3 to 0.4 s | 1.2 to 1.3 s | 9.9 to 23.9 s | 109.6 s |
| Peak memory of the verifier | 21 MiB | 24 MiB | 54 MiB | 373 MiB |
| Load: `COPY` with triggers and foreign keys | 2.3 to 3.4 s | 10.2 to 12.9 s | 71.0 to 119.8 s | 780.9 s |
| Load: balance check of every journal | 0.2 to 0.3 s | 0.9 to 1.2 s | 11.3 to 11.8 s | 339.1 s |
| Load: validation with SQL | 0.1 to 0.2 s | 0.5 to 0.7 s | 3.8 to 4.0 s | 33.5 s |
| Peak memory of the loader and of `psql`, the larger one | 25 MiB | 25 MiB | 25 MiB | 25 MiB |
| Peak memory of the database container, page cache included | 118 MiB | 191 MiB | 867 MiB | 2,048 MiB (its limit) |
| Database | 16 MB | 38 MB | 245 MB | 2,229 MB |
| `RECONCILE` over REST, first of three calls | 0.2 s | 0.3 to 0.5 s | 1.2 to 6.5 s | 5.1 s |
| `RECONCILE` over REST, third call | 0.1 s | 0.2 s | 1.2 to 1.5 s | 4.5 s |
| `EOD` for 30 January | 0.9 s | 1.9 s | 4.5 s | not run |
| `EOM` for 30 January | 2.2 s, 213 journals | 16.7 s, 2,171 journals | 68.3 s, 21,659 journals | not run |
| `SOD` for 2 February | 0.2 s | 0.2 s | 0.4 s | not run |

All eight checks of `RECONCILE` passed for every profile, and again after the batches where these ran. The commands, from the root of
the repository:

```
mvn -f server package -DskipTests
python3 tools/datagen/trial.py demo --batches   # then small and medium
python3 tools/datagen/trial.py large
```

`trial.py` generates twice and compares, verifies, starts its own container on a random port, applies the migrations, starts the
server once, loads, starts the server again, calls `RECONCILE` and nine read queries, and prints all measurements. With `--batches` it
also closes 30 January and opens 2 February. It removes the container and the files at the end.

One `stress` run with 30,000 customers, 40,000 accounts, and 240,000 transactions took 20.3 s and 98 MiB for 220 MB of files, and
27.7 s to verify. As a rule of thumb, the files need 400 bytes per transaction, 2,100 per account, and 1,700 per customer. The database
needs up to three times as much, and its write-ahead log comes on top during the load.

## Limits

- The history has a fixed length. Its holidays before 2026 are kept in `nxdatagen/bankcalendar.py`, because the contract calendar
  starts in 2026.
- Rejected and expired approvals (7 each) and cash differences (3) do not grow with the profile.
- The files are written by one process. Memory grows with customers and accounts, not with transactions.
- The data set fits the contract version whose digests the manifest names. After a contract change, run the tests and the verifier.
- Loan instalments that fell due before the opening position count as paid without a journal of their own. The opening position holds
  the remaining principal.
