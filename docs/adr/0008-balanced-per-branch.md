# 0008. Books balance per currency and per branch

Status: accepted

## Context

A transfer between branches balances in total but leaves each branch one-sided. A bank with branch balancing needs both.

## Decision

An engine checks that debits equal credits per currency on the business lines. It then appends lines on GL 1900 so that each branch balances per currency as well, and checks again before it posts. Posted journals are never changed. A correction is a new journal that refers to the original.

## Consequences

- The first check runs before the inter-branch lines are added, because those lines would hide a one-sided journal.
- GL 1900 nets to zero over all branches, and the reconciliation proves it.
