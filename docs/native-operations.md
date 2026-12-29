# Running Nexus400 on an IBM i

**Everything on this page is NATIVE VERIFICATION PENDING.** The programs have never been compiled or run on an IBM i. The commands and
messages come from the sources. On Linux only two things were tried: `build.sh -n`, which prints the commands of each step, and
`tools/native-check.sh`, which reads and interprets the sources. Expect to find mistakes, and stop at the first message that differs from
the expected one.

This page gives the order and says what a run would prove. The details are in three documents next to the code:

| Document | Subject |
| --- | --- |
| [native/ibmi/README.md](../native/ibmi/README.md) | build, authorities, batch, tests |
| [native/ibmi/evidence/README.md](../native/ibmi/evidence/README.md) | capturing results so that others can check them |
| [server/docs/native-mode.md](../server/docs/native-mode.md) | the Java server in front of the IBM i, and the comparison of all scenarios |

## 1. Before you start

**Permission.** Use only a system whose owner allows this, best a partition for tests. The build creates the libraries `NEXUS400` and
`NXDATA`, a program in `QGPL`, a subsystem, profiles and authorization lists. The tests delete all rows of `NXDATA` many times. Never load
real data. A user profile and an object on that system can carry rights that nobody expects, so talk to its administrator first.

**Rights.** The profile that builds needs the right to create libraries, `*USE` authority to the commands `CRTJOBD` and `CRTSBSD`, which IBM
ships with public authority `*EXCLUDE`, and `*JOBCTL` for the subsystem. Step 5 needs `*ALLOBJ` and `*SECADM`.
[First run on a real system](../native/ibmi/README.md#first-run-on-a-real-system) says which step needs which.

### What the system has to offer

Check this before the first step. A build that stops halfway takes longer to clean up than the check takes. **No public or shared IBM i is
assumed to offer all of it.** The commands come from the documentation of IBM, see [references.md](references.md#ibm-i), and were never run.

Run these queries in Run SQL Scripts of IBM i Access, or save them to a file and run `db2 -t -f FILE` in Qshell:

```sql
select OS_VERSION, OS_RELEASE from SYSIBMADM.ENV_SYS_INFO;

select PRODUCT_ID, PRODUCT_OPTION, RELEASE_LEVEL, LOAD_ERROR, TEXT_DESCRIPTION
  from QSYS2.SOFTWARE_PRODUCT_INFO where PRODUCT_ID in ('5770SS1', '5770ST1', '5770WDS');

select SPECIAL_AUTHORITIES, LIMIT_CAPABILITIES, STORAGE_USED, MAXIMUM_ALLOWED_STORAGE
  from QSYS2.USER_INFO_BASIC where AUTHORIZATION_NAME = user;

select distinct LOCAL_PORT from QSYS2.NETSTAT_INFO
 where TCP_STATE = 'LISTEN' and LOCAL_PORT in (22, 23, 449, 992, 9471, 9475, 9476);
```

In a PASE shell, whether your profile may use the commands of the build. `NO` means that the command is missing or that you lack the right.
`system "CHKOBJ ..."` without the redirection tells which: CPF9801 or CPF9802.

```
for c in CRTLIB CRTJRN CRTRPGMOD CRTSQLRPGI CRTSRVPGM CRTPGM CRTBNDCL CRTDSPF RUNSQL RUNSQLSTM CRTJOBQ CRTJOBD CRTSBSD STRSBS SBMJOB; do
  if system "CHKOBJ OBJ(*LIBL/$c) OBJTYPE(*CMD) AUT(*USE)" > /dev/null 2>&1; then echo "$c yes"; else echo "$c NO"; fi
done
```

| Needed | You see it in | If it is missing | Then this stays pending |
| --- | --- | --- | --- |
| IBM i 7.5 or later | The first query, or `DSPSFWRSC` | Stop. Every program is compiled for V7R5M0, and no older target was tried | Everything |
| ILE RPG compiler, 5770-WDS | The second query, and `CRTRPGMOD` in the list of commands | Stop. No RPG can be compiled | Everything |
| SQL precompiler, 5770-ST1 | The second query, and `CRTSQLRPGI` | Only the [rule tests](#with-one-library-and-nothing-else) work, because they have no SQL | Everything with a database |
| The right to create libraries and schemas | `CRTLIB`. `CREATE SCHEMA` asks for the same right | With two libraries of your own create the journal by hand, see [below](#on-a-shared-system-libraries-of-your-own). With one library the spike and the rule tests work | With one library, everything after `rules.txt` |
| Journaling and commitment control | `build/build.sh spike` tries both. A table is journaled when it is created in a library with journal `QSQJRN` | Stop after the rule tests. Without a journal no posting can be rolled back | Everything with a database |
| Job description and subsystem | `CRTJOBD` and `CRTSBSD`, and `*JOBCTL` in the third query | Ask the administrator for `*USE` to the two commands. Without them the build stops before the first table, and the spike and the rule tests remain. Without `*JOBCTL` ask for `STRSBS`. If nobody starts the subsystem, run the scenarios one by one, for example `SCENARIO=SC-001 build/build.sh test`, and single batches in your own job with `CALL PGM(NXEOD) PARM('*NEXT')`. `NXDAY` and option 5 of the menu do not work | Without the commands, everything after `rules.txt`. Without the subsystem, `test.txt`, because it has to hold the tests with several jobs too |
| SQL procedures and triggers | They need no right beyond that to your schema and to `CRTPGM`. The step "creating tables and views" of the build tries them | The build stops there. Go on as without the subsystem commands | Everything after `rules.txt` |
| A display session | Port 23, or 992 with TLS, in the fourth query, and a sign-on screen in a 5250 emulator. With `LIMIT_CAPABILITIES` `*YES` you cannot type commands on a command line | Leave out step 6. Commands work from PASE | The screens |
| Host servers with TLS | Ports 449, 9476 and 9471, and 9475 for the reset, in the fourth query. From the machine of the server `openssl s_client -connect HOST:9471 < /dev/null` shows the certificate | Leave out steps 7 and 8. Do not switch TLS off on a system that you share, because the data would travel readable | The way through the server, `evidence/parity/native.json` |
| PASE and Qshell | Options 33 and 30 of 5770SS1 in the second query. `uname` in the shell answers `OS400` | `build.sh` does not run. `build/build.sh -n` prints the commands on any machine. Set the path of the IBM i in them and enter them on a 5250 command line | Nothing by itself. Save the spooled files and job logs instead of the captured text |
| The right to create profiles, `*ALLOBJ` and `*SECADM` | The third query | Leave out step 5 and the profiles of step 7. On a shared system leave them out in any case | Authority at run time |
| A short path to the sources | <code>printf %s "$PWD" &#124; wc -c</code> in `native/ibmi`: at most 200, without quotes | `build.sh` refuses a longer one. Copy the sources to a shorter path | Nothing |
| Storage | `STORAGE_USED` and `MAXIMUM_ALLOWED_STORAGE` of the third query, in kilobytes. No maximum shows as null | The sources take 2 MB. What the build and its journal take was never measured, so ask for room before you begin. A build that ran out of it can be repeated | Nothing |

If your system does not offer enough, look for another one: a partition of your own, a trial of a cloud provider, or the test system of a
colleague whose owner agrees. Send the table along with your question. This page knows no offer that fulfils it and promises nothing about
any provider.

### On a shared system: libraries of your own

This is the way for every system that other people use too. Nothing goes into `NEXUS400`, `NXDATA` or `QGPL`, two people do not
overwrite each other, and everything can be removed again. Choose names that begin with something of your own, here `JS`:

```
export PGMLIB=JSNXPGM DTALIB=JSNXDTA TOOLLIB=JSNXTOOL OUTLIB=JSNXTOOL SPIKELIB=JSNXSPIKE
system "CRTLIB LIB($TOOLLIB) AUT(*EXCLUDE)"
build/build.sh spike
build/build.sh build
system "STRSBS SBSD($PGMLIB/NXBATCHS)"
system "CALL PGM($PGMLIB/NXRULET)"
build/build.sh test
build/build.sh diag
```

- Write what each step prints to a file, as [step 4](#4-first-run-with-its-evidence) does. The manifest finds the commit whatever the
  libraries are called.
- Read your names wherever this page and the two others say `NEXUS400`, `NXDATA` or `NXSPIKELIB`. The server has
  `NEXUS_NATIVE_SCHEMA` and `NEXUS_NATIVE_PROGRAM_LIBRARY` for them.
- **Leave out `auth`.** The profiles and authorization lists that it creates belong to the whole system and have fixed names. Without it all
  objects belong to you, and the claim about authority stays pending.
- Leave out `NXDAY`, unless you may add objects to `QGPL`: it keeps a message queue there while it waits.
- Two subsystems of the same name cannot be active at the same time. When `STRSBS` ends with CPF1010, somebody else has a `NXBATCHS`
  running.
- `test` starts ten jobs at once and ends one of its own. Ask the administrator first.
- `diag` prints jobs of other people if you may see them. Do not publish such a file.

When two libraries were given to you and you may not create any, use them as `PGMLIB` and `DTALIB`, and set `TOOLLIB` and `OUTLIB` to the name
of `PGMLIB`. `CREATE SCHEMA` would have made a journal in `DTALIB`, so make it by hand first:

```
system "CRTJRNRCV JRNRCV($DTALIB/QSQJRN0001)"
system "CRTJRN JRN($DTALIB/QSQJRN) JRNRCV($DTALIB/QSQJRN0001)"
```

Then run the spike with the last command of the first block in [the next section](#with-one-library-and-nothing-else), with `LIB=$DTALIB`, delete
table, program and module `NXSPIKE`, and build.

`clean` deletes the two libraries themselves, so do not run it on libraries that somebody gave you.

### With one library and nothing else

Two steps work in one library, without the right to create another, without a subsystem and without special authorities. They prove the
toolchain, and the calculation of interest, tax, fees and rounding. Nothing of the bank itself runs. In `native/ibmi`:

```
LIB=JSMITH1 ROOT=$(pwd) OUT=$HOME/nexus400-evidence
mkdir -p "$OUT"
system "CRTJRNRCV JRNRCV($LIB/QSQJRN0001)"
system "CRTJRN JRN($LIB/QSQJRN) JRNRCV($LIB/QSQJRN0001)"
SPIKELIB=$LIB build/build.sh -n spike | sed 1d | sh > "$OUT/spike.txt" 2>&1

for m in nxmoney nxcalr nxintr nxloanr nxfxr; do
  system "CRTRPGMOD MODULE($LIB/$m) SRCSTMF('$ROOT/qrpglesrc/rules/$m.rpgle') REPLACE(*YES) TGTRLS(V7R5M0) INCDIR('$ROOT') TGTCCSID(*JOB)"
done
system "CRTSRVPGM SRVPGM($LIB/NXRULES) MODULE($LIB/NXMONEY $LIB/NXCALR $LIB/NXINTR $LIB/NXLOANR $LIB/NXFXR) EXPORT(*SRCFILE) SRCSTMF('$ROOT/qsrvsrc/nxrules.bnd') ACTGRP(*CALLER) TGTRLS(V7R5M0)"
system "CRTRPGMOD MODULE($LIB/NXRULET) SRCSTMF('$ROOT/tests/rules/nxrulet.pgm.rpgle') REPLACE(*YES) TGTRLS(V7R5M0) INCDIR('$ROOT') TGTCCSID(*JOB)"
system "CRTPGM PGM($LIB/NXRULET) MODULE($LIB/NXRULET) BNDSRVPGM(($LIB/NXRULES)) ACTGRP(*NEW) TGTRLS(V7R5M0)"
system "CALL PGM($LIB/NXRULET)" > "$OUT/rules.txt" 2>&1
```

The line with `sed` leaves out the first command of the spike, which creates a schema. Expected are the same two results as in the table of
[step 4](#4-first-run-with-its-evidence). There is no `build.txt` that names the commit, so write it down beside the files. To clean up,
delete table and program `NXSPIKE`, the programs `NXRULET` and `NXRULES` with their modules, then journal and receivers `QSQJRN`.

## 2. Bring the sources over

Use a clean checkout of one commit, because the evidence names it. With Git in PASE clone the repository there. Without it, send an
archive and note the commit:

```
git rev-parse HEAD
git archive --format=tar --prefix=nexus400/ HEAD | ssh USER@HOST 'cd $HOME && tar -xf -'
```

An archive holds no commit, so set `BUILDID` to the value of the first command before you build. Otherwise the build calls itself
`unknown`. The path to the sources may have at most 200 characters and no quotes. The sources are plain ASCII and need no conversion.

## 3. Read the commands before they run

In a PASE shell, in directory `native/ibmi` of the copy:

```
build/build.sh -n spike
build/build.sh -n build
build/build.sh -n auth
```

`-n` prints the CL commands and runs none. `PGMLIB` and `DTALIB` name other libraries, if `NEXUS400` or `NXDATA` exist already. The page
uses the default names.

## 4. First run, with its evidence

A first run on an empty system is the most valuable one, so capture it from the beginning. The commands are in
[Capture](../native/ibmi/evidence/README.md#capture). They write every message to a file. The order matters, because each step uses
what the one before has proved:

| Step | What happens | It worked when you read | A failure means |
| --- | --- | --- | --- |
| `spike` | compiles the smallest program with SQL, commits one row and rolls one back | `NXSPIKE passed: one row committed, one row rolled back` | compiler, precompiler or journaling is not as expected. Nothing of Nexus400 was touched |
| `build` | creates schema with journal, tables, views, programs, screens and synthetic data | `Nexus400 was built in NEXUS400 and NXDATA` | see [a build that stops](#when-something-fails) |
| `STRSBS` | starts the subsystem for the batch | the subsystem is active in `WRKACTJOB` | the profile lacks `*JOBCTL` |
| `NXRULET` | calculates interest, tax, fees and rounding for the shared test vectors | a TAP report without `not ok` | a rule calculates differently from the other engines |
| `test` | all scenarios, ten jobs at once, a job ended in the middle of a posting | `All tests passed` | the report shows the differences below each failed test |
| `diag` | prints jobs, commitment definitions, batch state and job log | `Diagnosis is complete` | it names the number of parts that failed |

The first command that a user of the bank would send is `NX_PING`, which changes nothing. Run SQL Scripts of IBM i Access can call it:

```
call NXDATA.NX_PING(?, ?, ?, ?)
```

It returns the build identifier, the release, the business date and the state of the day. When the identifier is the commit from step 2,
the installed programs belong to your sources.

`build` creates the schema with journal `QSQJRN`, and Db2 for i journals every table in it. Commitment control depends on that. After a
restore or a move check it, see [Append-only records and journaling](../native/ibmi/README.md#append-only-records-and-journaling).

## 5. Close the objects and add users

```
build/build.sh auth
```

Expected: `Authorities were set for NEXUS400 and NXDATA`. From here on only the gate programs can change the tables, with the authority
of `NXOWNER`, which has no password. Repeat the step after every later build. The profiles and lists are described in
[Authority](../native/ibmi/README.md#authority).

A person needs a user profile with the group and the initial program that the same section names, and a row that says who that is in the
bank:

```
insert into NXDATA.IBMI_PROFILE (profile_name, user_id) values ('JSMITH', 'TELLER01')
```

The staff of the bank come with the synthetic data, for example `TELLER01`, `HEADTLR01`, `BACKOFC01` and `OPER01`.

## 6. Work on the screens and run the day

Sign on with such a profile. The menu `NXMENU` offers internal transfer, posting inquiry, approvals, payment orders in doubt and the
batch monitor.

1. Choose 1. Enter debit account `001400000001`, credit account `001400000002` and an amount such as `250000`, then press Enter.
2. The next screen repeats the transfer and says that nothing has been posted yet. F10 posts it.
3. The receipt shows a reference. Choose 2 in the menu and enter that reference: a debit and a credit of the same amount.
4. Press F10 only once. If the result is unknown, press it again. The request keeps its key and posts at most once.

The user of the bank comes from the profile and cannot be typed. An amount above the authority of the teller goes to **Approvals**, where
another person decides.

The batch of the day is `CALL PGM(NXDAY) PARM('*YES')` or option 5 of the menu. In fresh data one till is open, so the first end of day is
refused. That is the expected answer and a good first look at a job log. How to close the till, go on, and interrupt a batch
on purpose, is in [A batch that is refused, and one that is
interrupted](../native/ibmi/evidence/README.md#a-batch-that-is-refused-and-one-that-is-interrupted). Everything about restarts is in
[Running the bank's day](../native/ibmi/README.md#running-the-banks-day).

## 7. Put the server and the web pages in front

The same web pages can work with the IBM i. The Java server then sends every command to `NXCMD` and never uses PostgreSQL. Follow
[native-mode.md](../server/docs/native-mode.md):

1. Give the server a trust store that holds only the authority of the IBM i. The driver does not compare host names.
2. Open the ports of the host servers to the machine of the server and to no other.
3. Give it the profile `NXRUN` with a password file. `NXRUN` reads views and calls two procedures, nothing else.
4. Start the server and ask `/actuator/health` on the management port. The component `ibmi` must say `AVAILABLE`. Any other state has its
   reason in the log.
5. Start the pages for a server, see [setup.md](setup.md#server-with-docker-compose). They must show **Native IBM i** as the engine.

## 8. Compare all scenarios and show the result

This sends every shared scenario through the server to the RPG programs and compares the state of the bank with the expected
documents. It resets the bank before each scenario, which needs a second profile with the rights of the owner. Create it for the run and
delete it afterwards. The preparation is in [Parity run on an IBM i](../server/docs/native-mode.md#parity-run-on-an-ibm-i).

On the machine of the server, with the captured files of step 4 copied to `evidence/native/<UTC time>`:

```
node tools/parity/run.mjs native --beside evidence/native/<UTC time>
python3 tools/evidence/native_manifest.py write evidence/native/<UTC time>
python3 tools/evidence/native_manifest.py check
node tools/evidence/index.mjs
```

The first command writes `evidence/parity/native.json`. The parity dashboard of the pages (menu option 41) reads this file and nothing
else for its native column, so the column stays pending until the file holds results. A scenario that differs is shown as different. Keep
it that way: a difference is a finding, not a reason to leave the file out.

Read each file for names of hosts, jobs and people before you publish it. Leave a file out if you must, and never edit one.

## When something fails

| What you see | Where to look |
| --- | --- |
| `Build stopped while ...` | The message names the step. The compiler listing is in the output queue of your job (`WRKSPLF`), the reason of a failed command in `DSPJOBLOG`. Correct the source and run `build` again. It is written to be repeated |
| `Authorities are incomplete, stopped while ...` | The same. Do not go on: some objects may be open to everybody or closed to the owner |
| A command with an error | The answer has the error of the contract and a correlation identifier. The audit record of the same request is in view `V_AUDIT` |
| A command without an answer | Do not send it with a new key. Ask for the result of the old one, as [native-mode.md](../server/docs/native-mode.md#when-a-command-gets-no-answer) describes |
| A failed command from the server | Its log names the job on the IBM i, for example `123456/QUSER/QZDASSINIT`. `DSPJOBLOG JOB(123456/QUSER/QZDASSINIT)` shows the messages |
| A batch that stopped | The message names the run, its step and the way to go on. The job has printed its log and the holder of the lock |
| Anything unclear | `build/build.sh diag`, before you end jobs or reset data |

More messages with cause and remedy are in [troubleshooting.md](troubleshooting.md#ibm-i).

## What a run would change

Each claim needs its own evidence. One successful step says nothing about the next.

| When this is recorded | This may be called VERIFIED, for that release and commit | This stays pending |
| --- | --- | --- |
| `spike.txt` passed | compiler, precompiler, journal, commit and rollback on this system | everything of Nexus400 |
| `build.txt` passed | the sources compile and bind | whether they do the right thing |
| `rules.txt` passed | interest, tax, fees and rounding as in the vectors | everything with a database |
| `test.txt` passed | the scenarios, competing jobs and the ended job, called on the system itself | the way through the server, the screens |
| `evidence/parity/native.json` with results | the scenarios that match, through JTOpen and the server | locks under load, the screens |
| notes and pictures of a person at a 5250 session | the screens that were tried | the others |

Until then [evidence.md](evidence.md) keeps NATIVE VERIFICATION PENDING. `node tools/docs/check.mjs` refuses a document that calls something
about IBM i verified while `evidence/parity/native.json` holds no result. One run on one system proves nothing about performance, other
releases or a production environment.

## Clean up

```
build/build.sh testclean
system "ENDSBS SBS(NXBATCHS) OPTION(*IMMED)"
CONFIRM=DELETE build/build.sh clean
```

Expected at the end: `Nexus400 was removed`. To keep the installation and only remove the test data, stop after the first command. After
`clean` these things stay and are removed by hand: the profiles, among them the reset profile, the authorization lists, program
`NXBUILD` and file `NXDIAGJ` in `QGPL`, schema `NXSPIKELIB`, spooled files, and the copy of the sources. With libraries of your own the
program and the file are in `TOOLLIB` and `OUTLIB`, and the schema has the name in `SPIKELIB`. See [Remove
everything](../native/ibmi/evidence/README.md#remove-everything).
