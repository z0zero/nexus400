# Benchmark

This benchmark measures internal transfers on the Java and PostgreSQL reference engine, over HTTP, on one machine. It answers two
questions: how long one complete posting takes, and how the rate changes when clients compete for processors or for the same
account.

It is no statement about IBM i. Nothing has been measured there. It is no promise for production either: see [the
limits](#limits-of-the-figures).

## Result

Every figure comes from [evidence/reference/benchmark-transfers.json](../evidence/reference/benchmark-transfers.json), measured at
commit `57ceaf8`. Times are in milliseconds, as the client sees them.

| Clients | Accounts | Posted per second | Half below | 95 % below | 99 % below | Processors busy |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 200, at random | 114.7 | 8.6 | 11.0 | 13.2 | 28.2 % |
| 4 | 200, at random | 436.9 | 8.5 | 14.6 | 18.8 | 79.3 % |
| 8 | 200, at random | 564.4 | 13.6 | 23.4 | 31.4 | 94.0 % |
| 16 | 200, at random | 550.6 | 26.7 | 54.4 | 75.4 | 97.1 % |
| 16 | one debited account | 107.0 | 148.0 | 230.8 | 289.1 | 35.4 % |

How to read it:

- **With 8 clients the processors are the limit.** Twice as many clients post no more transfers, they only wait twice as long.
- **One account is posted by one transfer at a time.** Sixteen clients that debit the same account reach about the rate of a
  single client, while two thirds of the processor time stay unused. The lock on the account causes this, and it has to: each
  transfer decides on the balance that the one before it left.

Every transfer was posted, the number of journals equals the number of answers, and the books balanced after the run. The file
lists these checks.

## What one transfer includes

Each one is a complete command: session, permission, request key, account and limit checks, locks, a balanced journal, new
balances, limit usage and the audit record, in one database transaction. PostgreSQL confirms the commit after it has written it to
disk (`synchronous_commit` and `fsync` are on).

## Environment

| Part | Value |
| --- | --- |
| Processors | 4, Intel Xeon at 2.10 GHz |
| Memory | 16,087 MiB |
| Server | Java 21.0.13.1, Spring Boot 4.2.1, in a container |
| Database | PostgreSQL 17.12 in a container, `shared_buffers` 128 MB, 100 connections at most |
| Clients | Python processes on the same machine, without a pause between two requests |
| Before the run | 1.3 % of the processor time in use |

## Method

[tools/evidence/README.md](../tools/evidence/README.md#method-of-the-benchmark) describes it: 200 funded accounts, 30 seconds of
warm-up that do not count, then 20 seconds for each line of the table.

## Repeat and compare

It needs Docker, Python 3.11 or later, Git and a clean checkout, because the result names the commit it belongs to. It builds the
server, starts a sandbox of its own with an empty database and removes both at the end.

```sh
python3 tools/evidence/benchmark.py
git diff evidence/reference/benchmark-transfers.json
```

The first command prints each level and replaces the file. The second one shows old and new values side by side. A shorter trial
is `python3 tools/evidence/benchmark.py --warm-up 5 --seconds 5`, but its percentiles rest on few requests.

A comparison only means something when machine, settings and load are the same. To judge a change of the code, run both versions
on one idle machine, several times and in turn, and look at how much two runs of the same version differ first.

To keep a result, run `node tools/evidence/index.mjs` afterwards and commit both files. To discard it, use `git checkout
evidence/reference/benchmark-transfers.json`.

## Limits of the figures

- Clients, server and database share four processors. There is no network between them.
- Each level ran once, for 20 seconds. The run recorded before this one, on the same machine and with the same code for postings, was
  5 to 18 percent faster at every level. Differences of that size mean nothing.
- A client waits for its answer before it sends the next request. When the server is slow, fewer requests arrive, and the high
  percentiles look better than they would with customers who arrive on their own.
- The database was nearly empty. A bank with years of journals was not measured.
- Only internal transfers inside one branch were measured: no cash, no loans, no approvals, no batch.

Times for loading, checking and reading a bank of up to 100,000 customers are in [evidence/data](../evidence/data). They have the
same limits.
