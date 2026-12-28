# 0010. A static public demo

Status: accepted

## Context

A public demo of a bank invites sign-in forms, shared state and running costs.

## Decision

The demo is the web application with the TypeScript engine. It runs in the visitor's browser, needs no sign-in, stores its state in that browser and can be reset at any time. It is a set of static files. Its data is synthetic, and it is labelled as a simulation.

## Consequences

- Visitors cannot see or disturb each other's work.
- The demo shows measured results of the other engines only as recorded evidence, with date and environment.
