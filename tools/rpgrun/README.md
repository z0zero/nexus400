# rpgrun

Runs the RPG sources of `native/ibmi` without an IBM i. The interpreter reads the source of NXCMD and of the
modules behind it and executes them statement by statement. PostgreSQL 16 stands in for Db2 for i. The purpose is
to find logic defects early.

**This is no native evidence.** Every output line and every file says:

> Interpreted by the project's own interpreter on a PostgreSQL stand-in. Not IBM i, not an IBM compiler result, not native evidence.

Results have the evidence class `INTERPRETED_STAND_IN`. They carry no `provenance` value of
`contracts/schema/normalised-state.schema.json`, so nothing can take them for a native result.

## Use

```
node tools/rpgrun/cli.mjs run-scenarios               all contract scenarios
node tools/rpgrun/cli.mjs run-scenarios SC-001 SC-007 some of them
node tools/rpgrun/cli.mjs run-scenarios --log         also show the job log of scenarios that differ
node tools/rpgrun/cli.mjs run-scenarios --root DIR --contracts DIR   another source tree
node tools/rpgrun/cli.mjs run-tests                   the RPG test programs that NXTEST runs on an IBM i
node tools/rpgrun/cli.mjs run-tests SC-012 SC-029     some of them
node tools/rpgrun/cli.mjs run-faults                  one command per operation and kind of batch, one failing SQL statement at a time
node tools/rpgrun/cli.mjs run-faults TRANSFER_INTERNAL
cd tools/rpgrun && node --test                        tests
```

Needs Node 22 and the server programs of PostgreSQL 16 or later. They are found in `/usr/lib/postgresql/<version>/bin`,
on the `PATH` or in `RPGRUN_PG_BIN`. No running server is used. The tool creates a private cluster in a temporary
directory (`RPGRUN_DIR`), reachable only through a socket file there, and removes it at the end. All scenarios
take about half a minute on one core.

| Outcome | Meaning |
|---|---|
| `MATCH` | The state after the last step equals `contracts/fixtures/expected`. Every envelope has the members, HTTP status and message text of the contract. Every command has one audit record that says the same and holds the digest of its payload. Every audit seal can be computed again from `V_AUDIT`. |
| `DIFFERS` | Something is different. Every place is listed. |
| `NOT IMPLEMENTED` | A step reached an operation that is still a stub. The steps before it were compared. Never counted as a match. |
| `STOPPED` | The source uses something the interpreter does not know. The message has file, line and column. |

| Exit code | Meaning |
|---|---|
| 0 | No scenario differs or was stopped, every test passes, no fault has a finding |
| 1 | A scenario differs, a test fails, or a fault has a finding |
| 2 | Wrong usage or a missing requirement |
| 3 | A scenario was stopped |
| 4 | With `--require-all`: an operation is not implemented |

The result file is `tools/rpgrun/results/scenarios.json`, or the one named with `--out`. It holds the normalised
state, the counts and the job log of every scenario.

### The test programs

`run-tests` interprets NXTNEXT, NXTST01 and NXTSTW with the modules bound to them, so that they are known to work
before they judge a native build. They read the scenarios from the tables of `tests/scenario/nxfixt.sql`, call the
interpreted NXCMD and compare the state through the read views. The lines are those of the TAP report. SC-004 and
SC-005 run a second time with ten workers, one after the other.

The CL is not interpreted: a copy of the database and an UPDATE replace NXRESET, and the runner does the work of
NXTEST and NXTFAN. `test/reset.test.mjs` runs the UPDATE and the statement that NXRESET builds for every day of the
calendar. Both must open the same business days and refuse every other day. The interruption test NXTINT needs a job
that is ended, so it has no counterpart here.

### Failing SQL statements

The scenarios never show what a program does when SQL fails. `run-faults` takes the first accepted command of each
operation, and of each kind of batch, from the scenarios and runs it again and again on a copy of the same database.
In each run one statement fails instead of being executed, at its first and at its last execution.

| Fault | SQLCODE, SQLSTATE | At | Expected |
|---|---|---|---|
| `conflict` | -913, 57033 | statements that use a table, except at isolation level UR | A new attempt ends like the undisturbed command |
| `conflict in a trigger` | -723, 09000 with 57033 in condition 2 | INSERT, UPDATE, DELETE | The same |
| `error` | -901, 58004 | every statement | `INTERNAL_ERROR` with HTTP 500 and nothing left but one audit record, or the undisturbed result |

Tables are compared row by row. Clock values are left out, and numbers from sequences are replaced by their order.

A command that commits on its way keeps what it has committed. A batch run that answers `FAILED` is sent a second time
and must then end like an undisturbed one. An outgoing transfer may also stay `SENT` after an `error`, with or without the
answer of the rail in its message, but not after a conflict. All operations take about a quarter of an hour, so this
command is no part of `tools/native-check.sh`.

### Paths without a scenario

`test/native.test.mjs` lets each statement behind a refused command meet a conflict, `test/recon.test.mjs` changes data
behind the back of the gate, so that each check of a reconciliation fails once, and `test/callers.test.mjs` runs NXBSEND
with the helpers of the screens. It also shows that the gate leaves the open transaction of its caller alone. The screens
themselves need a display file and are not interpreted.

`test/batch.test.mjs` runs the end of day where no scenario does: before the seeded accruals, so that the interest of
a deposit shrinks, and while another job answers an order, rejects a request or uses an account.

`test/paths.test.mjs` drives payment commands that no contract scenario reaches: answers of the rail that arrive after
staff resolved the order, the correction of a wrong settlement, credits for odd account numbers, and a payroll of 500
lines. A second session on the same database acts between two statements of the first one, or holds a row lock until
the first one gives up.

## Parts

| File | Task |
|---|---|
| `src/machine.mjs`, `src/builtins.mjs` | Statements, calls, expressions and built-in functions on the syntax tree of `tools/rpgcheck` |
| `src/memory.mjs`, `src/text.mjs` | Storage as bytes with the layout of the declarations, CCSID 37 and 1208 |
| `src/sql/writer.mjs`, `src/sql/faithful.mjs` | Write a parsed SQL statement back, and prove that nothing of the source was lost |
| `src/sql/postgres.mjs`, `src/sql/functions.sql` | The differences between Db2 for i and PostgreSQL |
| `src/sql/schema.mjs` | Tables, views, sequences, triggers and seeds of `qsqlsrc` |
| `src/sql/runtime.mjs`, `src/sql/status.mjs` | Host variables, cursors, SQLCODE, SQLSTATE and the conditions of GET DIAGNOSTICS |
| `src/pg/` | The private server and a client whose calls wait for the answer |
| `src/system.mjs` | QMHSNDPM, QCMDEXC with DLYJOB, ALCOBJ, DLCOBJ, SNDMSG and CHGDTAARA, the hash APIs QC3CRTAX, QC3CALHA and QC3DESAX, `usleep`, data areas of the CL sources |
| `src/engine.mjs` | NXCMD called with the parameters of procedure NX_COMMAND, or by a program in another activation group |
| `src/nativetests.mjs` | NXTNEXT, NXTST01 and NXTSTW, called as CL calls them |
| `src/scenario.mjs`, `src/state.mjs` | Steps, normalised state from the read views, audit records and seals, comparison |
| `src/faults.mjs` | Commands with one failing SQL statement |

## Rules

**Nothing is guessed.** A statement, keyword, built-in function, SQL clause or path expression that is not
implemented stops the run. An answer of PostgreSQL that says something about the translation, such as a syntax
error, stops it too. It never becomes an SQLCODE.

**Storage.** One machine is one activation group. Global and STATIC storage, open cursors and the transaction last
from command to command, as they do in a job that calls NXCMD again. NXCMD and a program that calls it have a machine
and a connection each, so neither commits or rolls back for the other. Each scenario starts with a new machine and a
database copied from the seed.

**SQL errors.** A failed statement is rolled back alone and leaves the transaction open.

| Situation | SQLCODE | SQLSTATE |
|---|---|---|
| No row, or no row changed | 100 | 02000 |
| Lock timeout or deadlock | -913 | 57033 |
| Unique key | -803 | 23505 |
| Foreign key, check constraint, not null | -530, -545, -407 | 23503, 23513, 23502 |
| Value too long for the column | -404 | 22001 |
| Number too large for the column, for the host variable | -802, -304 | 22003 |
| Null without an indicator | -305 | 22002 |
| Several rows for SELECT INTO | -811 | 21000 |
| Cursor already open, not open | -502, -501 | 24502, 24501 |
| Value cut in the host variable | 0 | 01004 |
| Error inside a trigger | -723 | 09000, the own state is in condition 2 |

**Dialect.** `src/sql/postgres.mjs` overrides the writer only where the databases differ.

| Db2 for i | Stand-in |
|---|---|
| CHAR and VARCHAR compare without regard to trailing blanks | Type `bpchar`, whose comparisons and unique keys do the same |
| Length in bytes of the CCSID, a longer value fails | `db2.fit` on every assignment |
| ORDER BY, `<` and `>` in the order of CCSID 37 | `db2.ebcdic` as the sort key |
| Decimal assignment cuts | `trunc` |
| `WITH RS USE AND KEEP EXCLUSIVE LOCKS` | `FOR UPDATE` |
| `WITH RS` | `FOR SHARE` |
| VARCHAR of a decimal has no zero before the point | The zero is removed |
| LISTAGG WITHIN GROUP | `string_agg` with its ORDER BY |
| JSON_TABLE, JSON_VALUE, JSON_QUERY, JSON_OBJECT | Functions in schema `db2` that keep the text of the document. A column of JSON_TABLE without an ON ERROR clause follows the one of the table |
| SIGNAL in a trigger | `RAISE` with the same state |
| `NEXT VALUE FOR`, `FETCH FIRST`, `SYSIBM.SYSDUMMY1`, date arithmetic | The PostgreSQL form |

## Limits

What a run shows is the logic of the RPG and SQL sources. The interpreter and the sources have the same author team, so a wrong
reading of an IBM manual can be in both. Only a real run can show the rest: how the points below come out, and whether
anything compiles.

### Not interpreted at all

| Sources | What looks at them instead |
|---|---|
| All 18 CL programs: build, authority, message files, reset, the batch of the day, submitted jobs, NXTEST, NXTFAN, NXTINT | `rpgcheck` reads them. Two parts are used here: the data areas they create, and the UPDATE of NXRESET |
| The 6 display files and the screen programs NXMENU, NXTRF01, NXINQ01, NXAPR01, NXORD01 and NXBCH01 | `rpgcheck` reads them. Of NXSCREEN only the helpers that NXBSEND calls are run |
| NXBDUE, NXPING, NXSPIKE and the procedures NX_COMMAND and NX_PING | `rpgcheck` reads them. The runner calls NXCMD itself |
| NXTST02, which sees uncommitted rows from another job, and NXTTAP, which prints | They are loaded, but no run calls them |
| NXRULET | The interpreter of `rpgcheck` runs it |
| `SET OPTION`, `LABEL`, `GRANT`, `OR REPLACE`, system names, `CACHE` and `ORDER` of a sequence | Read and left out, see below for `SET OPTION` |
| Binder source, commands of the build, compiler listings | `rpgcheck` compares names, exports and keywords |

### Interpreted, but a real run can differ

| Topic | Here | On an IBM i |
|---|---|---|
| Intermediate results in RPG | The published formulas for digits and decimals, applied to exact integers. A literal without decimals counts as an integer, see the [arithmetic rules](../rpgcheck/README.md#arithmetic-rules) | The compiler decides, also about the type of a literal |
| Intermediate results in SQL | PostgreSQL keeps every digit of `+`, `-`, `*` and `SUM`. `/` stops the run | A decimal result has at most 31 digits and 31 decimals, or 63 digits for longer operands. `DECRESULT` can change that. A larger one is an error |
| Overflow and half adjust | A number that does not fit raises status 103, also in 8-byte integers. Half adjust and cut are done on exact values | The same is documented. Which message arrives, and which SQLCODE a number too large for a column gives, is unseen |
| Invalid data | Packed and zoned numbers in a structure without INZ raise status 907. An indicator that is neither `0` nor `1` stops the run, and so does an array that is assigned to a part of itself. A parameter that was not passed raises status 222 | The first can work with some bytes. The results of the others are unpredictable |
| Storage | Bytes in the declared layout. A pointer is a number in a table, without arithmetic | Real addresses, alignment, and the limits of the system for storage |
| Clock and time zone | `%TIMESTAMP`, `CURRENT TIMESTAMP` and the database use UTC. `CURRENT TIMEZONE`, which only NXCTX uses to find the bank's time, is always zero | The time zone of the system. A wrong setting shows only there |
| Waiting | `DLYJOB` and `usleep` only add up the time | They wait |
| Dates | ISO text, years 1 to 9999. A month that lacks the day gives its last day | The same is documented. A job with another date format is not tried |
| Trailing blanks | Comparisons, unique keys and groups ignore them, and a stored value keeps them. Of values that differ only in blanks, PostgreSQL chooses the one that a group shows | The same is documented for character data. The choice can differ |
| Varying fields | Length and content as bytes. A longer `%LEN` that would uncover old content stops the run | The old content shows |
| Order of rows | A query without `ORDER BY` has the order of PostgreSQL | Any order. Code that relies on one would not be noticed here |
| Cursors | All rows are read, checked and locked at OPEN | Rows can be read at each FETCH, so errors, locks and changes in between can come later. Without `INSENSITIVE` such a change can be seen |
| `SET OPTION` | Ignored. Isolation level, `CONACC(*CURCMT)`, date format and the end of cursors have no effect here, only the clause `WITH RS` of a statement has | They decide what a statement reads and when it waits |
| Isolation | `WITH UR` and `*CS` read the last committed rows and never wait. `WITH RS` locks the selected rows for sharing, and with `USE AND KEEP EXCLUSIVE LOCKS` for update | `UR` sees uncommitted rows. `CS` waits for a changed row, unless the committed version can be used, which needs the journal |
| Record locks | The rules and the row locks of PostgreSQL. Tests let one job hold a lock, but jobs do not run at the same time. A wait of 60 seconds ends the run, and a gate waits one second for a row of its caller | Db2 for i chooses the rows and tables it locks. It waits as long as `WAITRCD` of the table says |
| Timeout and deadlock | Both arrive as -913 | -911 is possible too, and which job loses is unseen |
| Object locks | `ALCOBJ` counts the locks of its own job and never meets another one | The run lock and the fault area are shared by all jobs |
| Commitment control | One connection for each activation group. A failed statement alone is undone. No journal is needed | A commitment definition for each activation group, or one for the whole job after `STRCMTCTL CMTSCOPE(*JOB)`. A table without a journal cannot take part |
| Activation groups | New storage for each job. Service programs are found by the name of a procedure | Storage lasts until the group is reclaimed. Signature, library list and `ACTGRP` decide what is activated |
| A job or system that ends | Not tried. A session is only closed | Recovery from the journal. NXTINT looks at it |
| Errors in RPG | A failed call gives the caller status 202, and an escape message 9999. An error that nobody handles ends the program | It is percolated, then a function check, and an inquiry message can wait for an answer |
| Program status | Only program, library, job, user and number are filled | Also the message, its data and the line |
| Messages and job log | `QMHSNDPM` writes `*DIAG` and `*INFO` with their text into a list and raises `*ESCAPE`. `SNDMSG` fills another list | Message queues, message files and second-level text. RPG and SQL write messages of their own. Whether a caller receives a message is decided by its place in the call stack |
| SQL answers | Only the codes of `src/sql/status.mjs`, warning 01004 and element 3 of `SQLERRD`. An error inside a trigger is -723 | Other warnings and codes are possible |
| Triggers | Written again as functions of PostgreSQL | Programs of their own, with the rights of their owner |
| Numbers from sequences | Never cached | An identity column or sequence can lose cached numbers when the system ends |
| JSON | PostgreSQL decides what is well-formed and which names are equal. `JSON_QUERY` keeps the text as it was written, `JSON_VALUE` of a number returns its digits, `JSON_OBJECT` writes no blanks. A document with `\u0000` or half a surrogate pair is not accepted | Not verified in any of these points |
| CCSID | The job has CCSID 37. A character outside it becomes X'3F' when it is stored in such a field. SQL sorts by the bytes of CCSID 37 | The CCSID and `SRTSEQ` of the job. In another CCSID some signs have other bytes, and the order can differ |
| Upper and lower case | `%UPPER` and `%LOWER` follow Unicode. `UPPER` in SQL changes only A to Z | Each follows the CCSID, letters with accents included |
| Precompiler, compiler, binder | Not run. Whether the sources are accepted is unknown, whatever `rpgcheck` says | The first result of a build |
| Authority | Everything is allowed | Adopted authority, `*PUBLIC` and authorization lists decide |
| Speed | Says nothing about an IBM i. A program stops after 200 million statements or 400 nested calls | Plans, indexes and journals decide |
