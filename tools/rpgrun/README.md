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
NXTEST and NXTFAN. `test/reset.test.mjs` runs the UPDATE and the statement that NXRESET builds for every business day of the
calendar and expects the same days from both. The interruption test NXTINT needs a job that is ended, so it has no counterpart here.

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
with the helpers of the screens. The screens themselves need a display file and are not interpreted.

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
| `src/engine.mjs` | NXCMD called with the parameters of procedure NX_COMMAND |
| `src/nativetests.mjs` | NXTNEXT, NXTST01 and NXTSTW, called as CL calls them |
| `src/scenario.mjs`, `src/state.mjs` | Steps, normalised state from the read views, audit records and seals, comparison |
| `src/faults.mjs` | Commands with one failing SQL statement |

## Rules

**Nothing is guessed.** A statement, keyword, built-in function, SQL clause or path expression that is not
implemented stops the run. An answer of PostgreSQL that says something about the translation, such as a syntax
error, stops it too. It never becomes an SQLCODE.

**Storage.** One machine is one activation group. Global and STATIC storage, open cursors and the transaction last
from command to command, as they do in a job that calls NXCMD again. Each scenario starts with a new machine and a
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

- Assumed, not verified on Db2 for i: JSON_QUERY keeps the text of the document as it was written, JSON_VALUE of a
  number returns its digits, JSON_OBJECT writes no blanks between members, an error in a trigger arrives as -723.
- A cursor reads all rows when it is opened, as an INSENSITIVE cursor does on Db2 for i.
- Jobs do not run at the same time. A test can let one job hold a lock that another one needs, but the rules are those
  of PostgreSQL. How Db2 for i waits, escalates or detects a deadlock is not shown.
- Compiler findings, activation, authority and performance are not shown.
- The interpreter and the sources have the same author team. A wrong reading of the RPG reference can be in both.
