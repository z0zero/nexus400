# 0004. RPG behind one command gate

Status: accepted

## Context

JDBC, the 5250 programs and the batch jobs all need the native rules. If each of them opened its own transaction, the boundaries would differ by caller.

## Decision

The program NXCMD owns commit and rollback. It runs in the named activation group NXAG, and its commitment definition belongs to that group. Service programs use the activation group of their caller and leave the commit to it. The batch control in NXBATCH is the exception: NXCMD calls it for a batch, and it commits step by step, so that a restart finds what has been done. The Java adapter calls the external procedure `NX_COMMAND` through JTOpen. The 5250 programs use the same gate and have no update statements of their own.

## Consequences

- An interruption between debit and credit leaves an open transaction, which commitment control rolls back.
- Retries after a deadlock live in one place.
- These statements are design. Their effect on IBM i is NATIVE VERIFICATION PENDING.
