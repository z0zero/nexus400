# Nexus400 on IBM i

The native engine: free-form ILE RPG with embedded SQL, Db2 for i, CL and 5250 screens. It implements
`contracts/SPEC.md` on its own and shares only the contract files with the other engines.

**Status: NATIVE VERIFICATION PENDING.** No IBM i was reachable while this was written. Nothing here has been
compiled or run on one. What was checked, and how, is in [What was checked](#what-was-checked).

## Layout

| Directory | Content |
| --- | --- |
| `qsqlsrc` | One Db2 for i object per file. `install-order.txt` is the order of creation. |
| `qrpgleref` | Copy members: templates, prototypes, generated error constants. |
| `qrpglesrc` | `core` (NXCORE), `ops` (NXOPS), `rules` (NXRULES), `batch` (NXBATCH), `screen` (5250), `spike`, and the programs NXCMD, NXPING, NXBDUE and NXBSEND. |
| `qsrvsrc` | Binder source. Exports are only appended. |
| `qddssrc` | Display files and `screen-messages.json`, the source of the screen messages. |
| `qclsrc` | Build: NXBUILD, NXAUTH, NXRESET, NXDIAG, NXCLEAN, and the generated NXDDL and NXMSGS. Batch: NXDAY, NXSOD, NXEOD, NXEOM, NXEOY, NXBRUN, NXBSBM. Tests: NXTEST, NXTFAN, NXTINT, NXTCLN. |
| `build` | `build.sh` for PASE, `order.txt`, and its check against sourceorbit. |
| `tests` | Native tests: `rules` against the vectors, `scenario` against the contract fixtures. |
| `evidence` | How to capture results on a real system. |

Files carry their type in the name, as sourceorbit expects: `x.pgm.sqlrpgle` is a program, `x.sqlrpgle` a module,
`x.table` a table. The file name is the system name of the object.

## One command

1. The caller, JDBC or a 5250 program, passes operation, channel, user, request key and a JSON payload to `NXCMD`.
   JDBC goes through procedure `NX_COMMAND`.
2. `NXCMD` runs in activation group `NXAG`. That gives it its own commitment definition, so the caller's transaction is
   never touched. It alone commits and rolls back. One case is excluded: in a job that has a commitment definition of its own,
   started with `STRCMTCTL CMTSCOPE(*JOB)`, `NXCMD` would use that one and roll back the caller's changes. Do not call it
   from such a job.
3. It takes its locks in the order of `contracts/SPEC.md` section 4, writes journal, balances, usage, request record and
   audit record, and commits once. Cash postings lock the vault row of the branch and the customer row as well.
4. A lock conflict or a deadlock (SQLCODE -911 or -913, SQLSTATE 40001 or 57033) is rolled back and tried again, up to
   the bank parameter `retry.maxAttempts`. The transaction that writes the audit record of a refused command is repeated too.
5. An outgoing payment is committed before the rail is asked. The rail is asked once, and booking its answer is a transaction of
   its own that is repeated after a lock conflict. If it fails for good, the order stays `SENT` and keeps the answer as its
   message, for the staff who resolve it on `NXORD01`.
6. Every error is returned as a result, never as an exception. An operation without native code answers
   `NATIVE_OPERATION_UNSUPPORTED`.
7. A payload field whose name is written with JSON escapes, such as `"\u0061mount"`, is refused with `VALIDATION_FAILED`, and the
   answer does not say which field. The other engines read such a name. The server writes every name plainly before it calls, so
   only a program that calls `NXCMD` or `NX_COMMAND` itself can meet this. The names are not decoded, because the SQL reference does
   not say whether the JSON functions find and compare them as written.

Every operation of the contract has native code: TRANSFER_INTERNAL, REVERSAL, APPROVE, REJECT, TILL_OPEN, TILL_CLOSE, CASH_DEPOSIT, CASH_WITHDRAWAL
and RECONCILE; CIF_CREATE and CIF_UPDATE; ACCOUNT_OPEN, ACCOUNT_RESTRICT, ACCOUNT_REACTIVATE and ACCOUNT_CLOSE;
HOLD_PLACE, HOLD_RELEASE, VA_OPEN and VA_CLOSE; TD_OPEN, TD_BREAK and TD_INSTRUCTION; LOAN_ORIGINATE, LOAN_REPAY and
LOAN_PAYOFF; FX_DEAL and FX_RATE_SET; GL_JOURNAL; PARAMETER_UPDATE, EXCEPTION_RESOLVE and RISK_DISPOSITION;
ATM_WITHDRAWAL, VA_PAYMENT, BILL_PAYMENT, QRIS_PAYMENT and PAYROLL_BATCH; EXTERNAL_TRANSFER, ORDER_RESOLVE,
INCOMING_CREDIT and SUSPENSE_RESOLVE; BATCH_RUN with every step of SOD, EOD, EOM and EOY.

Menu `NXMENU` starts the transfer (`NXTRF01`), the posting inquiry (`NXINQ01`), the approvals (`NXAPR01`: waiting requests
with 1=Approve, 4=Reject, 5=Display), the payment orders in doubt (`NXORD01`: 1=Settled, 4=Rejected, 5=Display) and the
batch monitor (`NXBCH01`). The screens only read the database and send every change through `NXCMD`. When a read fails, for
example at a lock, the message says that the data is in use and the SQLCODE is in the job log. Enter tries again.

## First run on a real system

Copy the repository to the IFS and work in a PASE shell in directory `native/ibmi`. All sources are plain ASCII, so CCSID 819
and 1208 are both right as the tag of the stream files. `build.sh -n <step>` prints the CL commands without running them, on
any system.

The profile that builds needs the right to create libraries, and *USE authority to the commands `CRTJOBD` and `CRTSBSD`, which
IBM ships with public authority *EXCLUDE. *ALLOBJ covers both. Otherwise an administrator grants them, for example with
`GRTOBJAUT OBJ(QSYS/CRTJOBD) OBJTYPE(*CMD) USER(BUILDER) AUT(*USE)`. **On a shared system where nobody does that, this build
cannot run**, not even with `DATA=*NO`: step 2 ends with `Build stopped while creating the subsystem`, before any table exists.
Step 1 needs neither command.

Starting and ending a subsystem takes *JOBCTL. Step 3 needs *ALLOBJ and *SECADM and gives every object to `NXOWNER`. From then
on `reset`, `test`, `testclean`, `diag` and `clean` need a profile with *ALLOBJ, or one of the group `NXOWNER`. `build` needs
both special authorities or that group, because `CHGPGM` asks for them before it changes how a program adopts authority.

1. **Prove the toolchain:** `build/build.sh spike`. It compiles the smallest program that uses the SQL precompiler, commits
   one row and rolls one back. Expected: `NXSPIKE passed: one row committed, one row rolled back`. Stop here if it fails.
   Remove it with `system "RUNSQL SQL('drop schema NXSPIKELIB') COMMIT(*NONE) NAMING(*SQL)"`, or with the name in
   `SPIKELIB`. The step does not run again before that. If the command waits, answer `I` to message CPA7025 (receiver never saved)
   in message queue QSYSOPR.
2. **Build:** `build/build.sh build`. Libraries `NEXUS400` and `NXDATA` come from `PGMLIB` and `DTALIB`, and `QGPL`, which holds
   `NXBUILD` in this text, from `TOOLLIB`. On a shared system set them as [the guide](../../docs/native-operations.md) shows.
   `DATA=*NO` leaves out the synthetic data, the scenario tests and the fault data area. The step can be repeated, also after it
   stopped halfway: missing objects are created, the entries of the subsystem are set again, programs, views and triggers are
   replaced, rows and the numbers of sequences stay, and the synthetic data is loaded only while there is no business day.
   An index that exists stays as it is, because `CREATE INDEX` has no `OR REPLACE`: drop it first when its source changed.
   A schema from another version of the table sources is not converted, and its catalogue rows are not loaded again. Run
   `clean` before `build` when a file `*.table` or `seed-catalog.sql` changed.
3. **Close the objects:** `build/build.sh auth`, again after every later build, because new objects belong to their builder.
4. **Test:** `system "CALL PGM(NEXUS400/NXRULET)"` for the rules, then the [scenario tests](#scenario-tests).
5. **Prove the round trip:** `call NXDATA.NX_PING(?, ?, ?, ?)` over JDBC, for example in Run SQL Scripts. It returns the build
   identifier, the release, the business date and the state of the day.

Other steps:

| Step | Effect |
| --- | --- |
| `reset` | Empties a sandbox and loads the synthetic data. The profiles of `IBMI_PROFILE` stay. `BUSDATE=2026-02-13 build/build.sh reset` opens that business day, which must not be before 2026-01-02, when the seeded deposit starts. Its previous day becomes the business day before it in table `HOLIDAY`. A weekend or a holiday ends the step with an error: the data is loaded, and its own day stays open. Accounts, terms, rates and journals keep their dates, as the contract asks of `seedOverrides.businessDate`. |
| `diag` | Prints jobs, commitment definitions, batch state and the job log, and writes the journal entries to file `NXDIAGJ` in `OUTLIB` (QGPL). |
| `clean` | `CONFIRM=DELETE build/build.sh clean` deletes both libraries with all records. First `system "ENDSBS SBS(NXBATCHS) OPTION(*IMMED)"`. The profiles, the authorization lists, program `NXBUILD` in QGPL, file `NXDIAGJ` and the spooled files stay. |

The same without the script, for the build step:

```
CRTBNDCL PGM(QGPL/NXBUILD) SRCSTMF('/path/native/ibmi/qclsrc/nxbuild.pgm.clle')
         DFTACTGRP(*NO) ACTGRP(*CALLER) TGTRLS(V7R5M0) DBGVIEW(*SOURCE)
CALL     PGM(QGPL/NXBUILD) PARM(('/path/native/ibmi' (*CHAR 200)) ('NEXUS400' (*CHAR 10))
         ('NXDATA' (*CHAR 10)) ('build-1' (*CHAR 40)) ('*YES' (*CHAR 4)))
```

SQL source lines stay within 100 characters because the 7.5 precompiler reads no further.

## Running the bank's day

Service program `NXBATCH` holds the steps of `contracts/SPEC.md` section 8, their order and which batch comes next. CL only
submits, waits and reports. Each step is one unit of work with a record in `V_BATCH_STEP`.

Build the objects, then start the subsystem once: `STRSBS SBSD(NEXUS400/NXBATCHS)`. Its job queue `NXBATCHQ` runs one job at a
time. All programs below need `NEXUS400` in the library list, and a user profile of group `NXOPR` with an application user that
may run the batch: `insert into NXDATA.IBMI_PROFILE (profile_name, user_id) values ('JOPER', 'OPER01')`. `NXDAY` creates a
private message queue in QGPL, so the profile needs *ADD to that library, which *PUBLIC has as shipped.

| Command | Effect |
| --- | --- |
| `CALL PGM(NXDAY) PARM('*YES')` | Submits EOD, EOM and EOY when they are due, and SOD, one after the other. Waits for each and stops at a failure. |
| `CALL PGM(NXDAY) PARM('*NO')` | Submits the next batch only and returns. |
| `CALL PGM(NXEOD) PARM('*NEXT')` | Runs one batch in this job. The same for `NXSOD`, `NXEOM` and `NXEOY`. A date `YYYY-MM-DD` is also accepted. |
| Menu option 5 | `NXBCH01` lists the runs with their counts. 5 shows the steps, F5 refreshes, F10 starts or restarts the next batch after a confirmation. |

To run the day from the job scheduler, submit `NXDAY` to a queue other than `NXBATCHQ`, because it waits for jobs in that one:

```
ADDJOBSCDE JOB(NXDAY) CMD(CALL PGM(NEXUS400/NXDAY) PARM('*YES')) FRQ(*WEEKLY) SCDDATE(*NONE)
           SCDDAY(*ALL) SCDTIME(220000) JOBD(NEXUS400/NXBATCHD) JOBQ(QGPL/QBATCH) USER(JOPER)
```

**After a failure** the completion or escape message names the error, the run, its failed step and the way to go on. The job
that ran the batch has printed its job log and the holder of the run lock. Remove the cause and call the same program, or
`NXDAY`, again. The run goes on with the first step that is not done; finished steps are not repeated. A job that ended
abnormally is treated in the same way: Db2 for i rolls its open step back. `NXDIAG` also prints the runs, the steps, the jobs
of `NXBATCHS` and the run lock.

Only one batch can run. A second one is refused with BATCH_SEQUENCE, because the first holds an exclusive lock on data area
`NXBCHRUN` until its last commit. The system releases the lock when that job ends, however it ends.

**What waits for the batch.** Financial commands wait while a step holds the business day, and the seal of the audit records keeps
other commands out only while it looks up its last record, not while it computes the hash. `RECONCILE` holds the day exclusively
until it commits, as `contracts/SPEC.md` section 9 asks, because no isolation level of Db2 for i gives a snapshot across tables. It
reads the ledger once and the accounts twice in that time. Staff may run it on an open day, but every posting then waits, and one
that waits longer than the record wait time in all its attempts is refused. On a large ledger run it after the branches have
closed. How long it takes can only be measured on a real system.

## Scenario tests

They need a sandbox build (`DATA=*YES`) that nobody else uses, the active subsystem `NXBATCHS`, and a profile that may do what
`build.sh reset` does. **They empty the schema before every scenario.**

1. `system "STRSBS SBSD(NEXUS400/NXBATCHS)"`, unless it is active.
2. `build/build.sh test`, or `SCENARIO=SC-012 build/build.sh test` for one scenario.
3. `build/build.sh testclean` empties the test tables and loads the synthetic data again.

`NXTEST` asks `NXTNEXT` for the next scenario and its business day, and calls `NXRESET` with that day. Then test program
`NXTST01` sends every request of the scenario through `NXCMD` and reads the state through the views. Every part of an expected
document is a row in table `TEST_FACT`, and so is what was found:

| Kind | Content |
| --- | --- |
| `STEP` | Status, error and journal of a request, or the number of requests per outcome |
| `FIELD`, `RESULT`, `DATES` | Field of the error, names of the result fields, business dates of the envelope and of the audit record |
| `JOURNAL`, `NARRATIVE` | A journal with its lines, and its narrative when it has one |
| `BATCH` | A batch run with status, attempts, and the item and journal counts of its steps |
| `ACCOUNT`, `GL`, `DEPOSIT`, `LOAN`, `OPEN`, `DAY` | Balances, contracts that changed, open items, business day |

`NXTTAP` prints the comparison as TAP, with the differences below each failed test, and `NXTEST` ends with an escape message
unless all passed. A character that the CCSID of the job lacks is replaced in the report, not in the comparison. With `*ALL`,
three more tests follow:

- **SC-004 and SC-005 in ten jobs.** Hundred withdrawals of 100000 against 1000000 give ten successes. Fifty identical
  requests post once. `NXTFAN` submits the jobs while it holds a lock that they need. Each one sends a message when it has
  started, and with the last message the lock is released, so that they send at the same time.
- **Interruption between debit and credit.** `NXTINT` submits the first transfer of SC-001 with fault point
  `HOLD_AFTER_DEBIT`, waits until an uncommitted read sees the debit, prints the commitment definition and ends that job, its
  own, with `ENDJOB OPTION(*IMMED)`. Then the state must equal the one before, and the same request must post once.

The tests change the fault point `NXFAULT` for every job of the installation. `NXTCLN` and `NXRESET` clear it. If a run was
cancelled, look for jobs `NXTSTW` with `WRKSBSJOB SBS(NXBATCHS)` before you clean up. Each job leaves its log in the output
queue of the user.

A scenario passes or it does not. There is no way to skip one, and `NXTTAP` marks a report that ended early as incomplete.

## Authority

| Profile or list | Purpose |
| --- | --- |
| `NXOWNER` | Owns every object, has no password. |
| `NXRUN` | The application server. SELECT on the views, EXECUTE on the two procedures. |
| `NXSCR` | Group of the 5250 users. Can start `NXMENU`. |
| `NXOPR` | Group of the operators. Can start `NXDAY`, `NXSOD`, `NXEOD`, `NXEOM` and `NXEOY`. |
| `NXWEBL`, `NXSCRL`, `NXOPRL` | Authorization lists for the gate programs, for the menu and for the batch programs. |

RPG programs and service programs run with `USRPRF(*OWNER)`: during the call the owner's authority is added to that of the
user. So the tables stay closed to every runtime profile, and the only way to change them is `NXCMD`. For the same reason
*PUBLIC is excluded from the service programs. A caller that could bind to `NXCORE` would act as the owner.

The library list belongs to the user, so an adopting program never searches it for a program. It calls system programs as
`QSYS/...` and its own as `nxOwnObject(name)`, which adds the library that the running program came from. Rule LINK-LIBL of
`tools/rpgcheck` checks this. The CL programs of the batch do not adopt. They find their programs through the library list and
run with the authority of the operator, which covers these programs, the job description and the job queue.

`NXBSBM`, which submits a batch, does not use the authority that screen `NXBCH01` adopts. A 5250 user who starts batches there
needs `SUPGRPPRF(NXOPR)` as well. Without it the screen answers that the job was not submitted.

The application user of a 5250 session comes from table `IBMI_PROFILE`, never from the keyboard:
`insert into NXDATA.IBMI_PROFILE (profile_name, user_id) values ('JSMITH', 'TELLER01')`. Give such a profile
`GRPPRF(NXSCR) CURLIB(NEXUS400) INLPGM(NEXUS400/NXMENU) INLMNU(*SIGNOFF) LMTCPB(*YES)`.

## Append-only records and journaling

Triggers refuse UPDATE and DELETE on journals, journal lines, audit records and seals. They cannot stop the owner of the
tables: `TRUNCATE` ignores delete triggers by default, and an owner can disable a trigger, as `NXRESET` does. The protection
therefore depends on `NXOWNER` having no password and on nobody else having *OBJALTER.

`CREATE SCHEMA` creates journal `QSQJRN`, and every table created in the schema is journaled to it. Commitment control needs
this. A table that is moved or restored must be checked, for example in view `QSYS2.JOURNALED_OBJECTS`.

## Interrupting a posting on purpose

A sandbox build has data area `NXFAULT` in the program library. A command that reaches the named point behaves like this:

| Value | Effect |
| --- | --- |
| `AFTER_DEBIT` | The command fails after the debit, is rolled back and answers FAULT_INJECTED. |
| `HOLD_AFTER_DEBIT` | It waits up to five minutes after the debit, so that the job can be ended from outside. |
| `BEFORE_COMMIT` | Everything is written, then the command is rolled back and answers FAULT_INJECTED. |
| `AFTER_OUTGOING_COMMIT` | An outgoing payment is committed and its second transaction does not run. |

Set it with `CHGDTAARA DTAARA(NEXUS400/NXFAULT *ALL) VALUE('AFTER_DEBIT')` and clear it with a blank value.

## Generated files

`python3 tools/seed/build_native_seed.py [--check]` writes `seed-catalog.sql`, `seed-core.sql`, `reset.sql`, `grants.sql`,
`nxmsgs.pgm.clle`, `nxddl.pgm.clle` and `nxerr.rpgleinc` from `contracts/`, `install-order.txt` and `screen-messages.json`.
`python3 tools/seed/build_native_tests.py [--check]` writes `tests/scenario/nxfixt.sql` from `contracts/fixtures`. All of these
files are ASCII. A text with other characters is written as `json_value` of an escaped JSON string.
`node native/ibmi/build/check-order.mjs [--check]` writes `build/order.txt`.

## What was checked

`tools/native-check.sh` runs all of these. They read or interpret the sources. None of them is an IBM compiler result.

- `node tools/rpgcheck/cli.mjs check` parses RPG, embedded SQL, DDS, CL and binder source, and compares names, types, lengths,
  SQL columns, and the modules and service programs that `NXBUILD` binds.
- `node native/ibmi/build/check-order.mjs --check` compares the build with the dependency graph of sourceorbit.
- `python3 tools/seed/build_native_seed.py --check` and `build_native_tests.py --check` compare the generated files with the
  contracts.
- `python3 tools/evidence/native_manifest.py check` compares captures from a real system with their manifest. There are none.
- `node tools/rpgcheck/cli.mjs run-vectors` interprets the rule modules against `tools/rules/vectors.json`, and the tests in
  `tools/rpgcheck/test` interpret the JSON sort of `core/nxsort.rpgle`. The interpreter covers a subset of RPG and no SQL.
- `node tools/rpgrun/cli.mjs run-scenarios` interprets NXCMD and its modules with PostgreSQL in place of Db2 for i and
  compares the outcome of the contract scenarios. `run-tests` does the same with the test programs NXTNEXT, NXTST01 and NXTSTW,
  one worker after the other. [Limits](../../tools/rpgrun/README.md#limits) lists what this does not show, point by point.

`node tools/rpgrun/cli.mjs run-faults` is not part of the script, because it takes long. It lets each SQL statement of one command
per operation and kind of batch fail and compares the answer and the rows with the contract.

Not checked: whether anything compiles, binds or runs, authority at run time, locks and deadlocks on Db2 for i, what `SET OPTION`
says about isolation and committed reads, the time zone of the system, submitted jobs and their messages, recovery after an
interruption, screens on a terminal, and performance.
