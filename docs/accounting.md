# Accounting

This document explains how Nexus400 keeps its books: which accounts it uses, what each transaction posts, how it calculates
interest, tax and fees, and where it is simpler than a real bank. [SPEC.md](../contracts/SPEC.md) is binding for every rule.
The sections below name the part of it that they explain.

The examples are real results. `SC-012 J6` means journal `J6` in the expected document of scenario SC-012 in
[contracts/fixtures/expected](../contracts/fixtures/expected). Every engine is compared with these documents. The rule explorer
of the web application shows the same rules with their code in all three languages, see [tools/rules](../tools/rules/README.md).

In the tables, `D 001/2010 750,000` is a debit of GL account 2010 at branch 001. Amounts are rupiah unless a currency is named.
Examples across branches leave out the inter-branch lines, which have a section of their own.

All customers, rates and amounts are synthetic. The bank follows no accounting standard and makes no claim to.
[references.md](references.md) lists the official sources of the values that have one.

## Chart of accounts

[gl-accounts.json](../contracts/catalog/gl-accounts.json) has the 32 accounts. The groups are:

| Codes | Group | Remark |
| --- | --- | --- |
| 1010, 1020, 1030 | Cash in the vault, in the tills and in the ATM network | |
| 1110 to 1140 | Settlement accounts of the payment rails | Synthetic, one per rail |
| 1200, 1210 | Loan principal and loan interest receivable | 1200 is a control account |
| 1300, 1310 | Currency position and its rupiah side | |
| 1900 | Inter-branch account | Zero over all branches |
| 2010, 2020, 2030 | Savings, giro and term deposits | Control accounts |
| 2100, 2200 | Interest payable, withholding tax payable | |
| 2300, 2310, 2400 | Suspense, outgoing clearing, biller settlement | |
| 3010, 3020 | Share capital, retained earnings | |
| 4010 to 4040 | Fees, loan interest, penalties, cash overage | |
| 5010 to 5030, 5900 | Interest expense, cash shortage, operating expense | |
| 1990, 2990 | Sundry assets and liabilities | For manual journals |

A **control account** is the sum of customer accounts. A posting to it always names the customer account, and the reconciliation
compares both sides. A **centralised** account posts at the head office, branch 000, wherever the transaction started. Only
accounts marked `manual` accept manual journals. Assets and expenses normally have debit balances, all others credit balances.

*Simplified:* one flat list of accounts, no cost centres, no off-balance items. The codes are invented.

## Balance per currency and branch

*[SPEC.md, section 3](../contracts/SPEC.md#3-journals)*

Debits equal credits in every journal, per currency and per branch and currency. When a journal touches two branches, the
engine adds lines on account 1900, so that each branch balances on its own.

A transfer of 750,000 from an account in Bandung (001) to one in Jakarta (002), SC-003 J1:

| Branch | Debit | Credit |
| --- | --- | --- |
| 001 | 2010, account 001400000001: 750,000 | 1900: 750,000 |
| 002 | 1900: 750,000 | 2010, account 002400000001: 750,000 |

Account 1900 is zero over the whole bank, and the check `INTERBRANCH` proves it. The engine checks the balance per currency before
it adds these lines. Otherwise they would hide a journal with one side missing.
[ADR 0008](adr/0008-balanced-per-branch.md) has the reasons.

*Simplified:* branches never settle account 1900 among each other, and it carries no interest.

## Corrections

*[SPEC.md, section 3](../contracts/SPEC.md#3-journals) and [section 5, REVERSAL](../contracts/SPEC.md#5-operations)*

A posted journal never changes. A correction is a new journal `REV` that swaps debit and credit in every line, inter-branch lines
included. It always needs a second person, and each journal can be reversed once. SC-003 J3 takes back 100,000 between
Surabaya and Jakarta. The original stays visible and shows the status `REVERSED`.

*Simplified:* a reversal has the date on which it is posted. There is no back value and no correction of interest.

## Rounding

*[SPEC.md, section 1](../contracts/SPEC.md#1-money-rates-and-rounding)*

Amounts round half up to the posting scale of the currency: whole rupiah, two decimals for USD, SGD and EUR. A formula multiplies
first, divides last and rounds once at the end. Accruals keep six decimals. Interest days are calendar days over 365.

For 100.45 EUR at 19,450 the product is 1,953,752.5, and the customer receives 1,953,753 (SC-017 J3).

*Simplified:* ISO 4217 gives the rupiah two decimals. The sandbox posts whole rupiah, because nothing smaller is paid out.
[references.md](references.md) has the sources for the currency list and the rounding of tax.

## Cash

*[SPEC.md, section 5](../contracts/SPEC.md#5-operations): TILL_OPEN, CASH_DEPOSIT, ATM_WITHDRAWAL*

| Code | Transaction | Debit | Credit | Example |
| --- | --- | --- | --- | --- |
| `TIL` | Till opened | 1020 | 1010 | SC-009 J1: D 001/1020 2,000,000, C 001/1010 2,000,000 |
| `DEP` | Cash deposit | 1020 | Customer | SC-009 J2: D 001/1020 750,000, C 001/2010 750,000 |
| `WDL` | Cash withdrawal | Customer | 1020 | SC-009 J3: D 001/2010 500,000, C 001/1020 500,000 |
| `TIC` | Till closed | 1010 counted, 5030 shortage | 1020 expected, 4040 overage | SC-009 J5: D 001/1010 2,345,000, D 001/5030 5,000, C 001/1020 2,350,000 |
| `ATM` | ATM withdrawal | Customer | 1030 | SC-010 J1: D 001/2010 2,500,000, C 000/1030 2,500,000 |

The expected cash of a till is opening plus cash in minus cash out. In the example the teller counted 5,000 less than the
2,350,000 that should have been there. The difference goes to expense at once and opens an exception, so that somebody has to
explain it. Larger differences need approval.

*Simplified:* tills hold rupiah only and no denominations. The bank operates no ATM itself. The daily limit of an ATM withdrawal
has an official counterpart, the limit per transaction is invented, see [references.md](references.md).

## Transfers and payments

*[SPEC.md, section 5](../contracts/SPEC.md#5-operations): TRANSFER_INTERNAL to SUSPENSE_RESOLVE*

| Code | Transaction | Debit | Credit | Example |
| --- | --- | --- | --- | --- |
| `TRF` | Internal transfer | Customer | Customer | SC-003 J1: D 001/2010 750,000, C 002/2010 750,000 |
| `VAP` | Virtual account payment | Customer | Owner of the virtual account | SC-018 J1: D 001/2010 1,000,000, C 003/2020 1,000,000 |
| `BIL` | Bill payment | Customer, with fee | 2400, 4010 fee | SC-018 J2: D 001/2010 350,000, D 001/2010 2,500, C 000/2400 350,000, C 001/4010 2,500 |
| `QRP` | QRIS payment | Customer | 1140 | SC-018 J4: D 001/2010 75,000, C 000/1140 75,000 |
| `PAY` | Payroll | Employer, with fees | Each employee, 4010 fees | SC-018 J5: D 001/2020 7,500,000, D 001/2020 3,000, C 001/2010 2,000,000, C 001/2010 2,500,000, C 002/2010 3,000,000, C 001/4010 3,000 |
| `EXO` | Outgoing payment | Customer, with fee | 2310, 4010 fee | SC-019 J1: D 001/2010 1,000,000, D 001/2010 2,500, C 000/2310 1,000,000, C 001/4010 2,500 |
| `EXS` | Outgoing payment settled | 2310 | Settlement account of the rail | SC-019 J2: D 000/2310 1,000,000, C 000/1110 1,000,000 |
| `EXI` | Incoming payment | Settlement account of the rail | Customer | SC-020 J1: D 000/1110 1,250,000, C 001/2010 1,250,000 |
| `SUS` | Incoming payment without a usable account | Settlement account of the rail | 2300 | SC-020 J2: D 000/1110 300,000, C 000/2300 300,000 |
| `SUR` | Suspense item resolved | 2300 | Customer, or back to the rail | SC-020 J7: D 000/2300 300,000, C 001/2010 300,000 |

An outgoing payment has two journals. `EXO` takes the money from the customer and puts it into clearing (2310) before the rail is
asked. `EXS` clears it when the rail accepts. When the rail refuses, a `REV` gives amount and fee back. When the rail does not
answer, the amount stays in clearing until the back office has found out what happened. The balance of 2310 is always the sum of
the open orders.

*Simplified:* the rails are synthetic adapters that answer at once. There are no clearing hours, no cycles, no settlement
with the central bank and no merchant discount. The amounts per rail and the fees of BI-FAST, SKNBI and BI-RTGS follow the sources
in [references.md](references.md). The other fees are invented.

## Interest on savings and giro

*[SPEC.md, section 6](../contracts/SPEC.md#6-interest-tax-and-fees)*

The end of day accrues interest up to the next business date. The rate is the one of the highest tier that the balance reaches,
and it applies to the whole balance.

30 January 2026 is a Friday, so the accrual covers three days. In Jakarta two rupiah accounts have a balance:

| Balance | Rate | Calculation | Interest |
| --- | --- | --- | --- |
| 15,000,000 | 1.5 | 15,000,000 × 1.5 × 3 / 36,500 | 1,849.315068 |
| 4,250,000 | 0.5 | 4,250,000 × 0.5 × 3 / 36,500 | 174.657534 |

Each account keeps the exact accrual with six decimals and the rounded figure that has been posted. A day posts only the change of
the rounded figure, here 1,849 and 175. One journal per branch and currency carries the sum, SC-012 J6: D 002/5010 2,024,
C 002/2100 2,024. The method keeps interest payable (2100) equal to what the customers will be paid.

At month end the interest is paid out. SC-012 J10 for a balance of 12,500,000:

| Line | Amount |
| --- | --- |
| Interest payable 2100 | D 1,541 |
| Customer | C 1,541 |
| Customer, tax | D 308 |
| Tax payable 2200 | C 308 |

*Simplified:* interest accrues up to the next business date even across a month end, so a few days of the next month fall
into the old one. The fraction below one rupiah is dropped at month end. The balance of the day end counts, not the average.
Rates and tiers are invented.

## Tax on interest

*[SPEC.md, section 6, Tax](../contracts/SPEC.md#6-interest-tax-and-fees)*

The bank withholds 20 percent of the interest: 1,541 × 20 / 100 = 308.2, posted as 308. A rupiah account with a balance of at most
7,500,000 pays no tax, SC-012 J12: D 001/2100 230, C 001/2010 230. Interest in foreign currency is always taxed. The tax stays
in account 2200 until finance remits it with a manual journal, as scenario SC-043 does.

*Simplified:* the official limit adds up all deposits of a customer. The sandbox looks at each account alone.
[references.md](references.md) names the regulations.

## Fees

*[SPEC.md, section 6, Monthly fee](../contracts/SPEC.md#6-interest-tax-and-fees)*

| Code | Fee | Debit | Credit | Example |
| --- | --- | --- | --- | --- |
| `FEE` | Monthly fee | Customer | 4010 | SC-012 J25: D 001/2010 10,000, C 001/4010 10,000 |
| in the journal of the transaction | Service fee for bills, payroll lines and outgoing payments | Customer | 4010 | SC-018 J2 above |

The monthly fee is taken after the interest has been paid, from active accounts only, and never more than the available balance.
A service fee has a line of its own, so the statement shows it apart from the amount.

*Simplified:* fee income has no value added tax and counts at once. The monthly fees are invented.

## Term deposits

*[SPEC.md, section 6, Term deposit accrual and Maturity](../contracts/SPEC.md#6-interest-tax-and-fees)*

| Code | Event | Debit | Credit | Example |
| --- | --- | --- | --- | --- |
| `TDO` | Placement | Customer | 2030 | SC-015 J1: D 001/2020 10,000,000, C 001/2030 10,000,000 |
| `ACT` | Daily accrual | 5020 | 2100 | SC-012 J9: D 001/5020 2,671, C 001/2100 2,671 |
| `TDM` | Maturity | 2100, tax from the receiver, principal for a payout | Receiver, 2200, linked account for a payout | SC-026 J201: D 001/2100 20,658, C 001/2020 20,658, D 001/2020 4,132, C 001/2200 4,132, D 001/2030 8,000,000, C 001/2020 8,000,000 |
| `TDB` | Broken before maturity | 2100, 2030 | 5020, linked account | SC-015 J4: D 001/2100 24,932, C 001/5020 24,932, D 001/2030 10,000,000, C 001/2010 10,000,000 |

The accrual is calculated from the start of the term each time, never added up day by day, so rounding cannot build up. The seeded
deposit of 10,000,000 at 3.25 percent has run 28 days on 30 January and 31 days on the next business date, which is its maturity:

- 10,000,000 × 3.25 × 31 / 36,500 = 27,603
- 10,000,000 × 3.25 × 28 / 36,500 = 24,932, already posted
- The end of day posts the difference of 2,671.

At maturity the customer has three choices: pay out everything, keep the principal invested, or keep principal and net interest
invested. SC-026 J202 shows the last one: D 002/2100 25,822, C 002/2030 25,822, D 002/2030 5,164, C 002/2200 5,164.

*Simplified:* breaking a deposit forfeits all accrued interest and costs nothing else. A maturity on a holiday is processed
at the next start of day, with interest up to the maturity date. Rates and the minimum placement are invented.

## Loans

*[SPEC.md, section 7](../contracts/SPEC.md#7-loans)*

| Code | Event | Debit | Credit | Example |
| --- | --- | --- | --- | --- |
| `LND` | Payout with provision fee | 1200, fee from the customer | Customer, 4010 | SC-016 J1: D 001/1200 6,000,000, C 001/2010 6,000,000, D 001/2010 60,000, C 001/4010 60,000 |
| `LNI` | Instalment falls due | 1210 | 4020 | SC-012 J35: D 001/1210 120,000, C 001/4020 120,000 |
| `LNR` | Instalment paid | Customer | 1210, 1200, 4030 penalty | SC-016 J44: D 001/2020 1,066,331, C 001/1210 120,000, C 001/1200 946,185, C 001/4030 146 |
| `LNO` | Paid off early | Customer | 1200, 1210, 4020, 4030 | SC-016 J45: D 001/2020 11,057,449, C 001/1200 11,053,815, C 001/4020 3,634 |

The loan is an annuity: every instalment has the same amount, and the part for interest shrinks. The seeded loan has 12,000,000 over
12 months at 12 percent, which gives 1,066,185 per month. The first instalment has 1 percent of 12,000,000 as interest, 120,000,
and 946,185 as principal. The last one takes what is left, so rounding ends there.

The start of day makes an instalment due and books its interest as income. The end of day collects it when the settlement account
covers it in full. In SC-016 the money was missing and the customer paid one day late:
(946,185 + 120,000) × 5 × 1 / 36,500 = 146 is the penalty.

An early payoff adds the interest since the last due date: 11,053,815 × 12 × 1 / 36,500 = 3,634.

*Simplified:* interest becomes income on the due date and is not accrued daily. The provision fee is income at once. Interest
continues on overdue loans. There is no impairment, no collateral, no classification by quality and no partial payment.
All terms are invented.

## Foreign exchange

*[SPEC.md, section 5, FX_DEAL and FX_RATE_SET](../contracts/SPEC.md#5-operations)*

A deal has a rupiah side and a foreign side, and both currencies balance on their own. The accounts 1300 and 1310 connect them.

| Event | Lines in foreign currency | Lines in rupiah | Example |
| --- | --- | --- | --- |
| Customer sells | D customer, C 1300 | D 1310, C customer | SC-017 J1: D 001/2010 500 USD, C 000/1300 500 USD, D 000/1310 8,325,000, C 001/2010 8,325,000 |
| Customer buys | D 1300, C customer | D customer, C 1310 | SC-017 J2: D 001/2010 2,630,000, C 000/1310 2,630,000, D 000/1300 200 SGD, C 001/2010 200 SGD |

Both have the code `FXD`. The customer sells at the buying rate of the bank and buys at the selling rate: 500 USD × 16,650 =
8,325,000. A rate has a date and is usable for a limited number of days, set by the parameter `fx.rate.maxAgeDays`. Finance sets
rates, and a second person approves them.

*Simplified:* the position is never revalued, so the margin and the exchange differences stay in 1300 and 1310 and do not reach
income. There are no deals between two foreign currencies, no forward deals and no cash in foreign currency. All rates are invented.

## Suspense, exceptions and manual journals

*[SPEC.md, section 5, INCOMING_CREDIT, SUSPENSE_RESOLVE and GL_JOURNAL](../contracts/SPEC.md#5-operations)*

Money that arrives for an unknown, closed or blocked account is booked, not refused: it waits in account 2300 with the reason. The
back office credits the right account or returns the money, with approval.

Finance enters manual journals (`GLJ`), again with approval. SC-008 J1 books an expense in Bandung against a liability in Jakarta:
D 001/5900 1,000,000, C 002/2990 1,000,000. A manual journal cannot touch customer accounts, interest payable, suspense or
clearing, so nobody can bring a sub-ledger out of step by hand.

*Simplified:* an exception records a finding and its explanation. It does not post anything by itself.

## Day, month and year end

*[SPEC.md, section 8](../contracts/SPEC.md#8-business-dates-and-batch)*

The bank has one business date. It moves only when the batches have run, never with the clock.

| Batch | When | What it posts |
| --- | --- | --- |
| End of day | Every business day | Loan instalments (`LNR`), accruals (`ACS`, `ACT`) |
| End of month | After the last business day of a month | Interest and tax (`INC`), monthly fees (`FEE`) |
| End of year | After the last business day of a year | Closing of income and expense (`YEC`) |
| Start of day | Before the next business day opens | Maturities (`TDM`), interest of due instalments (`LNI`) |

The first three also reconcile the books and store the closing balance of every GL account. The end of day also expires open
approval requests, updates inactive and dormant accounts, and seals the audit log.

SC-012 runs the end of January 2026 in full. SC-023 closes a year. In Bandung, SC-023 J35 moves the result to retained earnings:

| Account | Debit | Credit |
| --- | --- | --- |
| 4010 Fee income | 75,000 | |
| 4020 Loan interest income | 1,432,110 | |
| 5010 Savings interest expense | | 4,762 |
| 5030 Cash shortage expense | | 25,000 |
| 3020 Retained earnings | | 1,477,348 |

*Simplified:* the close is per branch and currency. Retained earnings in foreign currency are not translated into rupiah. There is
no period for late entries, no tax on the profit and no dividend. The calendar follows the sources in
[references.md](references.md) for 2026 and 2027. After that only weekends count.

An account becomes inactive after 360 days without a transaction by the customer and dormant after 1,800 days. Interest, tax and
fees do not count as activity. [references.md](references.md) names the regulation and what is left out.

## Reconciliation

*[SPEC.md, section 9](../contracts/SPEC.md#9-reconciliation)*

Eight checks compare the books with the records behind them: the trial balance, the inter-branch account, customer accounts
against control accounts, tills, interest payable, loan interest, outgoing clearing and suspense. A difference opens an
exception. It does not stop the batch, because a bank has to be able to close its day and look for the cause.

## Reports

The balance sheet, the income statement and the trial balance are calculated from posted lines, per branch or for the bank.
Currencies are shown side by side and not added up. The reports are for the exercise and follow no format of an authority.
