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

**System.** IBM i 7.5 or later, because every program is compiled for V7R5M0. You need the ILE RPG compiler (5770-WDS), the SQL
precompiler (5770-ST1), Qshell and PASE. Step 7 needs the host servers and Java 21 on another machine.

**Rights.** The profile that builds needs `*ALLOBJ` and `*SECADM` for step 5, `*JOBCTL` for the subsystem, and the right to create
libraries. [First run on a real system](../native/ibmi/README.md#first-run-on-a-real-system) says which step needs which.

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
`NXBUILD` and file `NXDIAGJ` in `QGPL`, schema `NXSPIKELIB`, spooled files, and the copy of the sources. See [Remove
everything](../native/ibmi/evidence/README.md#remove-everything).
