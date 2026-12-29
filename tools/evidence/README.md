# Evidence

`evidence/` holds what was measured. Every file names its date, commit, machine and command, and `evidence/index.json` lists all of
them with their SHA-256. Nobody types a number: the web application shows what these files say.

Every file also names the `sources` it was made with and a digest of them (`digests.sources`), and the digest of `contracts/`. So
`index.mjs` can tell when something has changed since. A file without them is an error: nobody could tell whether it still holds.

The commit helps to find the time of a run. The proof rests on the digests: a history that was signed again has other commit hashes and
the same files, so a hash can be missing there while the digests still agree.

| Command | Writes |
|---|---|
| `node tools/evidence/index.mjs` | `evidence/index.json`. With `--check` it only compares and ends with 1 when the index is old or when a file contradicts itself or does not say what it tested. `--strict` also refuses results of an earlier version of what was tested. |
| `node tools/evidence/tests.mjs SUITE...` | `evidence/tests/SUITE.json`: how many tests passed, failed and were skipped, from the report of the suite. Without a suite it lists them. |
| `node tools/evidence/data.mjs PROFILE [--batches]` | `evidence/data/PROFILE.json`: a bank of `tools/datagen`, generated, verified, loaded and reconciled. `stress` also takes `--customers=N --accounts=N --transactions=N`. Needs Docker and the packaged server. |
| `node tools/parity/run.mjs ENGINE...` | `evidence/parity/ENGINE.json`, see `tools/parity/README.md` |
| `npm run quality --prefix web` | `evidence/quality/browser-quality.json`, after its result is copied there, see `web/e2e/quality/README.md` |

Run `index.mjs` after any of them and commit both files. `tests.mjs` does it by itself, because the suites of the web application
compare every evidence file with the index.

## Reference mode

Each script builds the checked-out commit, starts a compose project of its own with an empty database, works against it from
outside, writes one file to `evidence/reference/` and removes its containers and its volume. It needs Docker, Python 3.11 or
later and Git, and it refuses to run while the tested files have uncommitted changes, because the result names the commit.

| Command | Shows | File |
|---|---|---|
| `python3 tools/evidence/recovery.py` | The database stops and the server is killed while 8 clients transfer money, then the server is killed inside four batches | `recovery.json` |
| `python3 tools/evidence/contention.py` | 100 withdrawals of IDR 100,000 compete for IDR 1,000,000. One request arrives 50 times at once | `contention.json` |
| `python3 tools/evidence/benchmark.py` | Time and rate of internal transfers | `benchmark-transfers.json` |

A file holds the commit, the digests above, command, versions, hardware, load of the machine, every check with the expected and the actual value,
and what else the run observed. A script ends with 1 when a check failed, and the file then says `"passed": false`.

A host that needs further compose settings, for example a proxy for the image build, names them in `COMPOSE_FILE`:
`COMPOSE_FILE=compose.yaml:/path/to/override.yaml`.

### How the interruptions work

- A client that gets no answer, or an answer other than `POSTED`, sends the same request with the same key again until it is
  posted. Afterwards every key is sent once more and must return the stored result with the same reference.
- A batch of the core seed takes well under a second. To hit it inside a step, a database session holds the lock of one account
  that the step needs. The server is killed when it waits for this lock. In the first two batches the branches before that account
  are then already committed.
- A planned stop of the server must let a command finish that has to wait for 12 seconds. The client gets its answer.
- The state after the killed batches is compared with the state after the same batches without an interruption: all journals,
  balances, accrued interest, loans, deposits and open items. The steps of the runs must be the same with the same counts too. Two
  things differ and are checked by themselves: an interrupted batch has two attempts, and the audit seal covers the records of both.
- The books are checked twice, with the reconciliation of the bank and with sums over the stored journal lines.

### Method of the benchmark

- Clients, server and database run on the same machine. Every client is a process with one open connection and sends its next
  transfer when it has the answer to the last one. There is no pause between them.
- 200 funded accounts are opened first. In the workload `spread` each transfer picks two of them at random. In `one debited
  account` all clients debit the same account, so their transfers run one after the other.
- 30 seconds with 8 clients warm up the server and are not counted. Then each level runs for 20 seconds: 1, 4, 8 and 16 clients
  on `spread`, 16 clients on `one debited account`.
- The time is taken in the client from before the request to after the answer. Percentiles are measured values, nearest rank.
- A transfer is the complete command: session, permission, request key, checks, locks, journal, balances, limits and audit in one
  transaction. The database confirms a commit after it is written to disk; its settings are in the file.
- After the run the number of journals must equal the number of answers, and the books must balance.

What the numbers do not say:

- The clients take processor time from the server. The file shows how much, and how busy the machine was before the run.
- Every level runs once, in this order. If the server still gets faster after the warm-up, the later levels profit from it.
- With a closed loop a slow answer delays the next request, so the higher percentiles look better than they would for customers
  who arrive independently of each other.
- One short run on one machine says nothing about other hardware, a network between the parts, a large history or a long time.
- They describe the Java and PostgreSQL reference mode. They are no statement about IBM i.
