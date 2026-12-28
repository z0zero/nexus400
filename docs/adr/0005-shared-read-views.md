# 0005. Shared read views on both databases

Status: accepted

## Context

Queries for screens would otherwise exist twice, once for PostgreSQL and once for Db2 for i, and drift apart unnoticed.

## Decision

`contracts/read-views.json` defines the names, columns and types of the views. Both databases implement them, and the server reads only the views. A check compares the view definitions with the contract, and the response schemas name the view they come from.

## Consequences

- The query code uses the part of SQL that both databases accept.
- The PostgreSQL side is tested. The Db2 side is checked for names and types only, until a native run exists.
