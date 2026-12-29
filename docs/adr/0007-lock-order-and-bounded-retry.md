# 0007. One lock order and a bounded retry

Status: accepted

## Context

Concurrent transfers in opposite directions, payrolls and batches touch the same rows. Without an order they deadlock, and without a limit retries hide the problem.

## Decision

Decisions are made on rows read under a lock that is held until commit. All engines take locks in the order given in section 4 of the contract, accounts in ascending number. A deadlock, a lock timeout or a serialization failure rolls back the whole command and starts it again, at most the configured number of times with a short random delay. After that the command fails with `CONCURRENCY_EXHAUSTED`.

## Consequences

- Every important lock needs a test that fails when the lock is removed. `docs/testing.md` lists the trials with the reference engine.
- The rail adapter is called after the outgoing journal has committed, so no lock is held during an external call. An answer that never arrives leaves an order in doubt, which staff resolve under maker-checker.
