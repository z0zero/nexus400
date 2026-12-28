# 0006. Fixed precision and one rounding rule

Status: accepted

## Context

Binary floating point cannot represent most decimal amounts, and engines that round at different points disagree by one unit after a month of interest.

## Decision

Money is `DECIMAL(19,2)` in storage and a decimal string on the wire. Rounding is half up, away from zero, to the posting scale of the currency: 0 for IDR, 2 for USD, SGD and EUR. Daily accruals keep six decimals, and the difference between the rounded total and what is already in the ledger is posted. Formulas multiply before they divide and round once.

## Consequences

- RPG uses packed decimals with half adjust, Java `BigDecimal`, the browser integers of the smallest unit.
- The scenarios compare every balance and journal line exactly. The pure RPG rule modules are also run against a file of computed vectors.
