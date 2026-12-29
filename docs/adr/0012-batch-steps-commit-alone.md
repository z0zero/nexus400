# 0012. Batch steps commit on their own

Status: accepted

## Context

An end of day changes every account of the bank. In one transaction it would hold its locks for the whole run, and a failure in the last step would throw away the work of all others. In many transactions without a record, nobody could say after a failure what has been done, and a second start would post interest twice.

## Decision

A batch is a run of named steps. A step commits its effect together with its markers and its own record. A step with journals per branch and currency commits in as many parts. A restart is the same command again: it keeps the run, raises its attempt count, skips completed steps and goes on with the one that failed. A marker for each account, period or cycle keeps a repeated step from posting twice.

One lock covers the whole run, because the steps no longer share a transaction. It has to vanish with its process. PostgreSQL uses an advisory lock of an outer transaction that stays open while the steps commit in others, IBM i an exclusive object lock on a data area.

The end of day leaves the state `OPEN` in its first step, and only the last step of the start of day returns to it. Postings hold the day in share mode, so the first step waits for those that are under way, and none starts after it.

## Consequences

- Between two steps the bank is in a state that no single command produces. The day is not open then, so no posting sees it.
- The books balance after every step, because a step posts whole journals.
- A process that dies leaves a run in the state `RUNNING`. The next start finds the lock free and resumes the run.
- A server that was only thought to be dead must not commit another step after its run was resumed. In the reference engine each step compares the attempt count for this reason.
- The batch control is the one place in the native engine besides the command gate that commits.
