# 0001. One contract, independent engines

Status: accepted

## Context

The same banking rules have to run in RPG on IBM i, in Java on PostgreSQL and in the browser. If one engine were derived from another, or if all shared code, a wrong rule would be wrong everywhere and a comparison would prove nothing.

## Decision

`contracts/SPEC.md` and the JSON files beside it are the only description of behaviour. Each engine is written from them. A fourth program, the Python oracle in `tools/oracle`, computes the expected outcome of every scenario and is used by no engine. Parity means that the normalised state document of an engine equals the document of the oracle for the same fixture.

## Consequences

- Every rule is written several times. That cost is accepted, because the disagreements it exposes are the point of a modernization project.
- A rule changes in the contract, the oracle and the expected documents first, then in the engines.
- The oracle can be wrong too. Its totals are recomputed from journals by separate checks, and a rule that is broken on purpose has to change an expected document. `docs/testing.md` lists such trials.
