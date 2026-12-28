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
| `qrpglesrc` | `core` (NXCORE), `ops` (NXOPS), `rules` (NXRULES), `batch` (NXBATCH), `screen` (5250), `spike`, and the programs NXCMD and NXPING. |
| `qsrvsrc` | Binder source. Exports are only appended. |
| `qddssrc` | Display files and `screen-messages.json`, the source of the screen messages. |
| `qclsrc` | NXBUILD, NXAUTH, NXRESET, NXDIAG, NXCLEAN, and the generated NXDDL and NXMSGS. |
| `build` | `build.sh` for PASE, `order.txt`, and its check against sourceorbit. |
| `tests` | Native tests. |
| `evidence` | How to capture results on a real system. |

Files carry their type in the name, as sourceorbit expects: `x.pgm.sqlrpgle` is a program, `x.sqlrpgle` a module,
`x.table` a table. The file name is the system name of the object.

## One command

1. The caller, JDBC or a 5250 program, passes operation, channel, user, request key and a JSON payload to `NXCMD`.
   JDBC goes through procedure `NX_COMMAND`.
2. `NXCMD` runs in activation group `NXAG`. That gives it its own commitment definition, so the caller's transaction is
   never touched. It alone commits and rolls back.
3. It takes its locks in the order of `contracts/SPEC.md` section 4, writes journal, balances, usage, request record and
   audit record, and commits once. Cash postings lock the vault row of the branch and the customer row as well.
4. A lock conflict or a deadlock (SQLCODE -911 or -913, SQLSTATE 40001 or 57033) is rolled back and tried again, up to
   the bank parameter `retry.maxAttempts`.
5. Every error is returned as a result, never as an exception. An operation without native code answers
   `NATIVE_OPERATION_UNSUPPORTED`.

Written so far: TRANSFER_INTERNAL, REVERSAL, APPROVE, REJECT, TILL_OPEN, TILL_CLOSE, CASH_DEPOSIT, CASH_WITHDRAWAL
and RECONCILE; CIF_CREATE and CIF_UPDATE; ACCOUNT_OPEN, ACCOUNT_RESTRICT, ACCOUNT_REACTIVATE and ACCOUNT_CLOSE;
HOLD_PLACE, HOLD_RELEASE, VA_OPEN and VA_CLOSE; TD_OPEN, TD_BREAK and TD_INSTRUCTION; LOAN_ORIGINATE, LOAN_REPAY and
LOAN_PAYOFF; FX_DEAL and FX_RATE_SET; GL_JOURNAL; PARAMETER_UPDATE, EXCEPTION_RESOLVE and RISK_DISPOSITION;
ATM_WITHDRAWAL, VA_PAYMENT, BILL_PAYMENT, QRIS_PAYMENT and PAYROLL_BATCH; EXTERNAL_TRANSFER, ORDER_RESOLVE,
INCOMING_CREDIT and SUSPENSE_RESOLVE. The batch runs are a stub in `batch/nxbatch.rpgle`.

Menu `NXMENU` starts the transfer (`NXTRF01`), the posting inquiry (`NXINQ01`), the approvals (`NXAPR01`: waiting requests
with 1=Approve, 4=Reject, 5=Display) and the payment orders in doubt (`NXORD01`: 1=Settled, 4=Rejected, 5=Display). The
screens only read the database and send every change through `NXCMD`.

## First run on a real system

Copy the repository to the IFS with stream files in UTF-8, then run from a PASE shell. The builder needs *ALLOBJ and
*SECADM for step 3 only. `build.sh -n <step>` prints the CL commands without running them, on any system.

1. **Prove the toolchain:** `build/build.sh spike`. It compiles the smallest program that uses the SQL precompiler, commits
   one row and rolls one back. Expected: `NXSPIKE passed: one row committed, one row rolled back`. Stop here if it fails.
   Remove it with `system "RUNSQL SQL('drop schema NXSPIKELIB') COMMIT(*NONE) NAMING(*SQL)"`.
2. **Build:** `build/build.sh build`. Libraries `NEXUS400` and `NXDATA` come from `PGMLIB` and `DTALIB`. `DATA=*NO` leaves out
   the synthetic data and the fault data area.
3. **Close the objects:** `build/build.sh auth`.
4. **Test the rules:** `system "CALL PGM(NEXUS400/NXRULET)"`.
5. **Prove the round trip:** call `NXDATA.NX_PING(?, ?, ?, ?)` over JDBC.

Other steps: `reset` loads the synthetic data again, `diag` collects job log, commitment definitions and journal entries,
`CONFIRM=DELETE build/build.sh clean` removes everything.

The same without the script, for the build step:

```
CRTBNDCL PGM(QGPL/NXBUILD) SRCSTMF('/path/native/ibmi/qclsrc/nxbuild.pgm.clle')
         DFTACTGRP(*NO) ACTGRP(*CALLER) TGTRLS(V7R5M0) DBGVIEW(*SOURCE)
CALL     PGM(QGPL/NXBUILD) PARM(('/path/native/ibmi' (*CHAR 200)) ('NEXUS400' (*CHAR 10))
         ('NXDATA' (*CHAR 10)) ('build-1' (*CHAR 40)) ('*YES' (*CHAR 4)))
```

SQL source lines stay within 100 characters because the 7.5 precompiler reads no further.

## Authority

| Profile or list | Purpose |
| --- | --- |
| `NXOWNER` | Owns every object, has no password. |
| `NXRUN` | The application server. SELECT on the views, EXECUTE on the two procedures. |
| `NXSCR` | Group of the 5250 users. Can start `NXMENU`. |
| `NXWEBL`, `NXSCRL` | Authorization lists for the gate programs and for the menu. |

Programs and service programs run with `USRPRF(*OWNER)`: during the call the owner's authority is added to that of the user.
So the tables stay closed to every runtime profile, and the only way to change them is `NXCMD`. For the same reason
*PUBLIC is excluded from the service programs. A caller that could bind to `NXCORE` would act as the owner.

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
`node native/ibmi/build/check-order.mjs [--check]` writes `build/order.txt`.

## What was checked

`tools/native-check.sh` runs all of these. They read or interpret the sources. None of them is an IBM compiler result.

- `node tools/rpgcheck/cli.mjs check` parses RPG, embedded SQL, DDS, CL and binder source, and compares names, types, lengths
  and SQL columns.
- `node native/ibmi/build/check-order.mjs --check` compares the build with the dependency graph of sourceorbit.
- `python3 tools/seed/build_native_seed.py --check` compares the generated files with the contracts.
- `node tools/rpgcheck/cli.mjs run-vectors` interprets the rule modules against `tools/rules/vectors.json`, and the tests in
  `tools/rpgcheck/test` interpret the JSON sort of `core/nxsort.rpgle`. The interpreter covers a subset of RPG and no SQL.
- `node tools/rpgrun/cli.mjs run-scenarios` interprets NXCMD and its modules with PostgreSQL in place of Db2 for i and
  compares the outcome of the contract scenarios. See `tools/rpgrun/README.md` for what this does not show.

Not checked: whether anything compiles, binds or runs, authority at run time, locks and deadlocks on Db2 for i, recovery
after an interruption, screens on a terminal, and performance.
