# Evidence from a real system

There is none yet: **NATIVE VERIFICATION PENDING.** This directory only says how to capture it. Results go to
`evidence/native/<UTC timestamp>/` at the root of the repository, unedited, together with the commit that was built.

Run from a PASE shell in `native/ibmi`. `OUT` is the new directory. Read each file before you publish it: job logs and journal
entries name profiles, jobs and addresses.

| Claim | Commands |
| --- | --- |
| Which system | `uname -a > $OUT/system.txt`, and the rows of view `QSYS2.GROUP_PTF_INFO` |
| Toolchain works | `build/build.sh spike > $OUT/spike.txt 2>&1` |
| Everything compiles and binds | `build/build.sh build > $OUT/build.txt 2>&1` |
| Rules agree with the vectors | `system "CALL PGM(NEXUS400/NXRULET)" > $OUT/rules.txt 2>&1` |
| Round trip through RPG | `NX_PING` over JDBC, with the build id it returned |
| A transfer posts once | `NX_COMMAND` twice with the same key, both answers, and the rows of `V_JOURNAL_LINE` |
| An interruption leaves nothing | the steps below |

## Interruption between debit and credit

1. Save the balances of both accounts from `V_ACCOUNT`, and the number of rows in `V_JOURNAL`.
2. `system "CHGDTAARA DTAARA(NEXUS400/NXFAULT *ALL) VALUE('HOLD_AFTER_DEBIT')"`.
3. Send a transfer from another session. It waits after the debit.
4. `system "WRKCMTDFN JOB(*ALL) STATUS(*PENDING) OUTPUT(*PRINT)" > $OUT/pending.txt` shows the open unit of work.
5. End the waiting job with `ENDJOB OPTION(*IMMED)`.
6. Clear the data area, then `OUTLIB=QGPL build/build.sh diag > $OUT/diag.txt 2>&1`.
7. Save the journal entries of the unit of work:

   ```sql
   select ENTRY_TIMESTAMP, JOURNAL_CODE, JOURNAL_ENTRY_TYPE, COMMIT_CYCLE, OBJECT
     from table(QSYS2.DISPLAY_JOURNAL('NXDATA', 'QSQJRN', STARTING_RECEIVER_NAME => '*CURCHAIN')) x
    order by ENTRY_TIMESTAMP;
   ```

   The debit and its rollback (`C RB`) have the same commit cycle, and there is no commit entry (`C CM`) for it.
8. Save the same balances and count again. They must be equal to step 1.
9. Send the same request with the same key. It must post once.
