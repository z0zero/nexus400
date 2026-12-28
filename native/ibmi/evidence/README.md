# Evidence from a real system

There is none yet: **NATIVE VERIFICATION PENDING.** This directory only says how to capture it. Results go to
`evidence/native/<UTC time>/` at the root of the repository, unedited, with a manifest that names the commit that was built.

## Capture

Run this from a PASE shell in `native/ibmi`, on a system without Nexus400 and without schema `NXSPIKELIB`, with a profile as in
`../README.md`, section "First run on a real system". `system` writes the messages and the spooled files of a command to
standard output, so the reports land in the files. Set `OUT` once and stay in the same shell.

```sh
OUT=../../evidence/native/$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$OUT"
uname -a > "$OUT/system.txt"
qsh -c 'db2 "select * from QSYS2.GROUP_PTF_INFO"' >> "$OUT/system.txt" 2>&1
build/build.sh spike > "$OUT/spike.txt" 2>&1
build/build.sh build > "$OUT/build.txt" 2>&1
system "STRSBS SBSD(NEXUS400/NXBATCHS)"
system "CALL PGM(NEXUS400/NXRULET)" > "$OUT/rules.txt" 2>&1
build/build.sh test > "$OUT/test.txt" 2>&1
build/build.sh diag > "$OUT/diag.txt" 2>&1
build/build.sh testclean
```

| File | Claim | It holds when |
| --- | --- | --- |
| `system.txt` | The commands ran on IBM i | `uname` answers `OS400`. The PTF groups follow. |
| `spike.txt` | Precompiler, binder and commitment control work | it contains `NXSPIKE passed` |
| `build.txt` | Everything compiles and binds | it ends with `Nexus400 was built in` |
| `rules.txt` | The rule modules agree with the vectors | the TAP report is complete and has no `not ok` |
| `test.txt` | Scenarios, ten jobs at once and the interruption pass | the same, and every scenario of the contracts is in it |
| `diag.txt` | none, it helps to judge the others | |

If you want the authority as in production, run `build/build.sh auth > "$OUT/auth.txt" 2>&1` after the build. The programs then
run with the authority of `NXOWNER`, and the profile that starts the tests needs *ALLOBJ.

## Manifest

On any system with Python 3:

```sh
python3 tools/evidence/native_manifest.py write evidence/native/<UTC time>
python3 tools/evidence/native_manifest.py check
```

`write` records size and SHA-256 of every file, takes the commit from the build command in `build.txt`, and derives each claim
of the table from the file itself: `passed`, `failed` or `missing`. `check` repeats this and fails when a file or the manifest
was changed. `tools/native-check.sh` calls it. It cannot prove that a file came from a real system, so keep the spooled files.

Build from a clean checkout. Otherwise the commit does not describe what was built. If git is not installed on the system, set
`BUILDID` to the commit.

**Read each file before you publish it.** Job logs, commitment definitions and journal entries name profiles, jobs and
addresses. If something must go, leave the file out and say so. Do not edit it.

## The interruption by hand

`NXTINT` does this as part of the tests, and its `WRKCMTDFN` listing is in `test.txt`. To look at it yourself:

1. Save the balances of both accounts from `V_ACCOUNT`, and the number of rows in `V_JOURNAL`.
2. `system "CHGDTAARA DTAARA(NEXUS400/NXFAULT *ALL) VALUE('HOLD_AFTER_DEBIT')"`.
3. Send a transfer from another session. It waits after the debit.
4. `system "WRKCMTDFN JOB(*ALL) STATUS(*PENDING) OUTPUT(*PRINT)" > "$OUT/pending.txt"` shows the open unit of work.
5. End the waiting job with `ENDJOB OPTION(*IMMED)`.
6. Clear the data area with a blank value, then `build/build.sh diag > "$OUT/diag.txt" 2>&1`.
7. Save the journal entries of the unit of work:

   ```sql
   select ENTRY_TIMESTAMP, JOURNAL_CODE, JOURNAL_ENTRY_TYPE, COMMIT_CYCLE, OBJECT
     from table(QSYS2.DISPLAY_JOURNAL('NXDATA', 'QSQJRN', STARTING_RECEIVER_NAME => '*CURCHAIN')) x
    order by ENTRY_TIMESTAMP;
   ```

   The debit and its rollback (`C RB`) have the same commit cycle, and there is no commit entry (`C CM`) for it.
8. Save the same balances and count again. They must be equal to step 1.
9. Send the same request with the same key. It must post once.

## A batch that is refused, and one that is interrupted

SC-014 covers failure and restart in the tests. To see the messages and the job log of the CL programs:

1. On a 5250 command line: `ADDLIBLE NEXUS400`. Give your profile the application user of an operator:
   `insert into NXDATA.IBMI_PROFILE (profile_name, user_id) values ('YOURPROF', 'OPER01')`.
2. `build/build.sh reset`. One till of the synthetic data is still open, so `CALL PGM(NEXUS400/NXDAY) PARM('*YES')` ends with
   the message that EOD is refused, and nothing is posted.
3. Close the till. There is no screen for it, so use Run SQL Scripts:

   ```sql
   call NXDATA.NX_COMMAND('TILL_CLOSE', 'TELLER', 'TELLER01', 'evidence-till-close', '', 'en',
                          '{"countedAmount":"100000000.00"}', ?, ?);
   ```

   The first result has status POSTED. Then call `NXDAY` with `'*NO'`, and end the job that the message names with
   `ENDJOB OPTION(*IMMED)` while it works.
4. `build/build.sh diag > "$OUT/diag-batch.txt" 2>&1` shows the run as RUNNING with the steps that are done.
5. `CALL PGM(NEXUS400/NXDAY) PARM('*YES')` finishes the day. The run is COMPLETED, and its steps before the interruption keep
   the times of the first attempt.

## Remove everything

`build/build.sh testclean` keeps the installation. `system "ENDSBS SBS(NXBATCHS) OPTION(*IMMED)"` and then
`CONFIRM=DELETE build/build.sh clean` delete both libraries. What stays: the profiles and authorization lists, spooled files,
program `NXBUILD` and output file `NXDIAGJ` in library `QGPL`, and schema `NXSPIKELIB` until you drop it.
