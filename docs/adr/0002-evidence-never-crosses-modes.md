# 0002. Evidence never crosses modes

Status: accepted

## Context

A browser simulation, a local Java server and an IBM i partition can show identical screens. A reader cannot see from a figure where it was produced, and a green result from one mode is easily quoted for another.

## Decision

Every engine reports its mode, and the interface shows it at all times: SIMULATION, REFERENCE or NATIVE. Evidence files carry the class of the run that produced them. RPG source that an interpreter ran on PostgreSQL has a class of its own, INTERPRETED_STAND_IN, and never counts as native evidence. Claims in the documentation carry one of five labels: VERIFIED, LOCALLY VERIFIED, STATICALLY REVIEWED, NATIVE VERIFICATION PENDING or BLOCKED.

## Consequences

- The native column of the parity view stays pending until a run on IBM i is imported.
- The native mode answers with an error when IBM i is not reachable. It has no fallback to Java.
