# 0003. Every change is a command with a request key

Status: accepted

## Context

Clients lose responses. A teller who repeats a request, a channel that retries and an operator who restarts a batch must not post twice.

## Decision

All changes go through `POST /api/v1/commands/{operation}` with an `Idempotency-Key`. The key is stored with a fingerprint of the canonical payload in the same transaction as the effect. The same key and payload return the stored result, marked as a replay. The same key with another payload is refused. Refused and failed commands are not stored, so the key can be used again. Reads are separate resources over shared database views.

## Consequences

- A client can ask for the outcome of a key instead of sending the command again.
- The canonical form needs exact rules for blanks, zeros and character counts, because every engine must compute the same meaning.
- The API has commands instead of partial updates of resources.
