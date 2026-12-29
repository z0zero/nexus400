# Nexus400 engine contract

Normative behaviour for every Nexus400 engine: the IBM i native engine (RPG and Db2 for i), the local reference engine (Java and PostgreSQL) and the browser simulation (TypeScript). The three engines are implemented independently from this document and the JSON files beside it. When an engine and this document disagree, the engine is wrong or the document is amended through a reviewed change. Everything here is a sandbox simplification. No certification, regulatory compliance or production readiness is claimed.

Machine-readable companions: `catalog/*.json` (branches, currencies, GL, products, limits, fees, roles, operations, errors, transaction codes, calendar, parameters), `fixtures/seed-core.json`, `fixtures/scenarios/*.json`, `fixtures/expected/*.json`, `schema/*.json`, `openapi/nexus400.yaml`.

## 1. Money, rates and rounding

- Money is `DECIMAL(19,2)` in storage and a decimal string such as `"250000.00"` on the wire. Binary floating point is never used for money, rates or accruals.
- Each currency has a posting scale: IDR 0, USD, SGD and EUR 2. Every posted amount is a multiple of the posting scale unit and still stored with two decimals. Intermediate results keep up to 63 digits. On Db2 for i the formulas below run in RPG, or in SQL with a decimal result precision of 63.
- `round(x)` is HALF_UP (half away from zero) to the posting scale. `round6` and `round12` are HALF_UP to 6 and 12 decimals. RPG half-adjust (`eval(h)`, `%dech`) has the same behaviour.
- A plain decimal string matches `[0-9]+(\.[0-9]+)?`. Leading zeros are accepted and removed before the fingerprint. A missing, null or blank amount gives `VALIDATION_FAILED`. Any other value that is not a plain decimal string (a JSON number included), zero, or an amount above `999999999999.99` gives `AMOUNT_INVALID`. Clients send at most two decimals. A non-zero digit beyond the posting scale gives `AMOUNT_SCALE`. `TILL_CLOSE.countedAmount` may be zero.
- Annual rates are percentages in `DECIMAL(9,6)`. Accruals are `DECIMAL(19,6)`. FX rates are `DECIMAL(15,6)` IDR per foreign unit.
- An answer always writes an amount with two decimals and a rate or accrual with six, whatever the request looked like. That includes the amounts in the stored payload of an approval. A parameter value follows its type: `MONEY_IDR` two decimals, `RATE` six, `INTEGER` none, no leading zeros. Text stays as entered.
- `simpleInterest(balance, rate, days) = balance * rate * days / 36500`, multiplication before division, rounded once at the end by the stated function. Day count is actual/365.

## 2. Accounts and numbering

- CIF number: branch (3) + sequence (7), for example `0010000001`.
- Account number: branch (3) + product class (3) + sequence (6), for example `001400000001`, displayed `001-400-000001`. Sequences run per branch and class and continue after the highest seeded number. CIF, account and virtual account sequences have no gaps after a rollback: the next number is the highest existing one plus one, taken under a lock.
- Virtual account number: `88` + branch (3) + sequence (9), for example `88001000000001`.
- Journal reference: `NX` + a number without leading zeros. The core seed ends at `NX40018`, so the next posting is `NX40019`. Numbers are unique and increasing but gaps may occur after rollbacks. Comparison never relies on absolute references.
- Other identifiers: approval `AP`, payment order `PO`, suspense `SU`, exception `EX`, hold `HD`, risk flag `RF`, batch run `BR`, till session `TL`, reconciliation run `RC`, each followed by a number.
- Status values: approval `PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`; order `SENT`, `SETTLED`, `REJECTED`, `IN_DOUBT`; virtual account `ACTIVE`, `CLOSED`; customer `ACTIVE`, `INACTIVE`; suspense item and exception `OPEN`, `RESOLVED`; risk flag `OPEN`, `CLEARED`, `ESCALATED`; hold `ACTIVE`, `RELEASED`; till `OPEN`, `CLOSED`; batch run `RUNNING`, `COMPLETED`, `FAILED`; batch step `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`; reconciliation check `PASS`, `FAIL`.
- Account lifecycle: `ACTIVE`, `INACTIVE`, `DORMANT`, `CLOSED`. Restriction, independent of lifecycle: `NONE`, `DEBIT`, `CREDIT`, `ALL`.
- Transactional accounts are of kind `SAVINGS` or `GIRO`. Term deposit and loan accounts move only through their own operations. Using another kind gives `PRODUCT_NOT_ELIGIBLE`.
- Ledger balance: deposits increase with credits, loans increase with debits (positive means principal outstanding).
- `available = ledger - active holds - product minimum balance`. Loans and term deposits report available `0.00`.

## 3. Journals

A journal has a header and at least two lines. A line carries branch, GL code, optional account number, currency, `D` or `C`, and an amount greater than zero. A line has an account number only when its GL is that account's control GL, and only such lines change an account's ledger balance.

- For each currency, debits equal credits. For each branch and currency, debits equal credits after inter-branch lines. An engine must refuse to persist anything else (`UNBALANCED_JOURNAL`). The check per currency runs on the business lines before inter-branch lines are appended, because those lines would hide a one-sided journal. The check per branch and currency runs on the completed journal.
- Centralised GL codes (`centralised: true`) always post at branch `000`. Account lines post at the account's branch. Till and vault lines post at the till's branch. Fee, tax, interest payable and interest income or expense lines post at the branch of the account they relate to.
- Inter-branch lines: after the business lines, for each branch ascending and currency ascending where `net = debits - credits` is not zero, append GL `1900` at that branch, `C net` when net is positive, `D |net|` when negative.
- A line with a zero amount is omitted. A journal with no lines is not created and the command result is `COMPLETED` without a reference.
- Posted journals and lines are immutable at database level. Correction is only by a compensating reversal. The status `REVERSED` is derived from the existence of a reversal.
- Header: reference, transaction code, business date, value date (equals business date), origin branch, channel, maker, checker, narrative, request key, `reversalOf`, posted-at timestamp. Origin branch is the maker's branch for branch-scoped users. For bank-scoped and channel makers it is the branch of the account the command names as the one to debit (`fromAccountNo`, or `accountNo` of an ATM withdrawal, an account closing or a deposit break). Commands that name no such account, including REVERSAL, ORDER_RESOLVE, INCOMING_CREDIT and SUSPENSE_RESOLVE, use `000`. Batch journals use maker `BATCH`, channel `BATCH` and origin `000`. The journal amount shown in lists is the total of its debits in the currency of the first line, inter-branch lines left out.
- Narrative: one text of the request, unchanged after trimming, so no engine words it. It is `narrative` for cash postings, internal transfers and manual journals, `reason` for a reversal, an account closing and a deposit break, `batchName` for PAY, `terminalId` for ATM, `billReference` for BIL, `vaNo` for VAP, `merchantId` for QRP, `beneficiaryName` for EXO, and `senderName` for EXI and SUS. EXS and the REV of a payment order repeat the narrative of the EXO, SUR that of the SUS. Every other journal, all batch journals included, has none (null).

### Journal lines by transaction code

Order is as listed. `acct` lines use the account's control GL.

| Code | Lines |
| --- | --- |
| TIL | D 1020 amount, C 1010 amount (till branch) |
| TIC | D 1010 counted, D 5030 shortage, C 1020 expected, C 4040 overage |
| DEP | D 1020 (till branch), C acct |
| WDL | D acct, C 1020 (till branch) |
| ATM | D acct, C 1030 (000), D acct fee, C 4010 fee |
| TRF | D from, C to, D from fee, C 4010 fee |
| VAP | D from, C virtual account target |
| BIL | D from amount, C 2400 (000), D from fee, C 4010 fee |
| PAY | D from total, C each line account in line order, D from fee total, C 4010 fee total |
| QRP | D from, C 1140 (000) |
| EXO | D from amount, C 2310 (000), D from fee, C 4010 fee |
| EXS | D 2310 (000), C rail settlement GL (000) |
| EXI | D rail settlement GL (000), C acct |
| SUS | D rail settlement GL (000), C 2300 (000) |
| SUR | credit account: D 2300 (000), C acct. Return: D 2300 (000), C rail settlement GL (000) |
| TDO | D from, C term deposit acct |
| TDM | D 2100 gross, C destination gross, D destination tax, C 2200 tax, and for `PAYOUT` also D term deposit principal, C linked principal |
| TDB | D 2100 accrued, C 5020 accrued, D term deposit principal, C linked principal |
| LND | D loan principal, C settlement principal, D settlement fee, C 4010 fee |
| LNI | D 1210 interest, C 4020 interest |
| LNR | D from total, C 1210 interest, C loan principal, C 4030 penalty |
| LNO | D from total, C loan principal, C 1210 interest due, C 4020 accrued interest, C 4030 penalty |
| FXD | sell foreign: D from foreign, C 1300 foreign (000), D 1310 IDR (000), C to IDR. Buy foreign: D from IDR, C 1310 IDR (000), D 1300 foreign (000), C to foreign |
| ACS | D 5010, C 2100, one journal per branch and currency |
| ACT | D 5020, C 2100, one journal per branch and currency |
| INC | D 2100 gross, C acct gross, D acct tax, C 2200 tax |
| FEE | D acct, C 4010 |
| CLS | D 2100 accrued, C acct accrued, D acct tax, C 2200 tax, D acct total, C payout total |
| GLJ | as entered, centralised codes at `000` |
| REV | every line of the original with `D` and `C` swapped, inter-branch lines included |
| YEC | each income GL with balance (GL ascending), each expense GL, then 3020 net |

## 4. Command processing

Every change is a command: operation, channel, user, request key and payload. Results use one envelope (`schema/command-result.schema.json`) with status `POSTED`, `PENDING_APPROVAL`, `COMPLETED`, `REJECTED` or `FAILED`. An error whose HTTP status in `catalog/errors.json` is 500 or higher gives `FAILED`; every other error gives `REJECTED`.

**Envelope.** `businessDate` is the business date of the bank, and null only when it cannot be read. A batch run belongs to the date it names: when a run starts or resumes, its envelope, its audit record and everything it writes carry that date, also when it stops at a step before ROLL_DATE. So a start of day carries the day it opens. A refused BATCH_RUN carries the date of the bank, and so does an answer that cannot tell whether the run started, such as `OUTCOME_UNKNOWN`. A replay returns the stored date; its audit record carries the date of the bank. `requestKey` is null when the key is missing or malformed, in the envelope and in the audit record. `result` holds exactly the fields that `x-result` in `openapi/nexus400.yaml` names for the operation, plus `riskFlags` when the command is `POSTED` and its posting raised flags, and is null when there are none, for example while a request is pending. A FAILED batch run also returns its run and steps. A BATCH_RUN never names the flags that its journals raised; they stand in the list of risk flags like all others.

**Error field.** `error.field` names the one request field that the caller has to correct: the payload field that holds the wrong value or names the record that stopped the command. A field inside a list is a path with the index from zero, for example `lines[1].accountNo`. `requestKey` and `channel` name those parts of the request. It is null when no single field is to blame: the permission for the operation (check 1), a body that cannot be read, business day, batch order, open tills, the user's own till, a missing FX rate and every `FAILED` result.

- Two accounts that do not fit each other (`SAME_ACCOUNT`, `CURRENCY_MISMATCH`, `FX_PAIR_UNSUPPORTED`): the second one. A closing that needs a payout account: `payoutAccountNo`.
- Scale, range, limit, funds, vault and till cash: the amount. Without a single amount in the request: the account to debit (PAYROLL_BATCH, LOAN_REPAY, LOAN_PAYOFF), and `lines` for the balance and the vault rule of a GL_JOURNAL. The order `buy <= mid <= sell`: `mid`.
- REVERSAL and ORDER_RESOLVE: always the journal or the order, also when only another role may act on it (`FORBIDDEN`). A TILL_CLOSE for another user without the permission for it: `tellerId`.
- APPROVE and REJECT: `approvalId` for their own checks, and the field of the stored request for the checks that run again.
- Several wrong fields: unknown fields of the payload first, then its fields in the order of `catalog/operations.json`. A list is checked before its lines, and each line like a payload of its own. The amounts of the payload and of all lines come last. An unknown field is named only when its name consists of 1 to 40 letters and digits, otherwise `field` is null, because no engine repeats text it cannot trust.

**Explanations.** `error.detail`, the request summary of an approval, the `detail` of exceptions, risk flags, reconciliation checks and journal events, the `errorDetail` of batch runs and steps, and the adapter message are English explanations for a person. Engines word them freely and may leave out the optional ones. A client shows them and never decides on them.

Checks run in this order and the first failure is returned. Nothing is persisted for a rejected command except an audit record.

1. A valid session exists: `UNAUTHENTICATED`. A session carries the role it was issued with; a role change applies at the next sign-in. The user has the operation's permission: `FORBIDDEN`.
2. Request key present, 8 to 64 characters of `[A-Za-z0-9._:-]`: `IDEMPOTENCY_KEY_REQUIRED`.
3. Channel fits the identity (staff use `TELLER` or `5250`; the service identity uses only the `serviceChannels` of the operation in `catalog/operations.json`): `VALIDATION_FAILED`. The payload is a JSON object that has a UTF-8 form. Any other body, and one that holds half of a surrogate pair in a name or a text, gives `VALIDATION_FAILED` without a field before any field is looked at, because no engine could store or compare it as it was sent. Then the payload shape (required fields, enumerations, dates): `VALIDATION_FAILED`. Identifiers hold at most 64 and free text at most 140 characters, counted in Unicode code points after trimming, and an unknown field gives `VALIDATION_FAILED`. Whitespace here means space, tab, line feed and carriage return. It is removed around identifiers and free text, not around amounts, dates and enumerations. A control character (U+0000 to U+001F, U+007F to U+009F) that remains inside gives `VALIDATION_FAILED`, because it can change what a terminal shows. Null and blank text count as missing. Trimming and dropping happen before this check and before the fingerprint. Whole numbers are JSON numbers. Then amounts: `AMOUNT_INVALID`. Scale is checked once the currency is known, at the position given in the common account checks and in section 5: `AMOUNT_SCALE`.
4. Idempotency: a stored key with the same fingerprint returns the stored result with `replayed: true`; a different fingerprint gives `IDEMPOTENCY_KEY_REUSED`.
5. Business day is `OPEN` for operations with `financial: true`: `BUSINESS_DAY_CLOSED`. Parameter and rate changes belong to this group, so terms cannot change between end of day and the period-end batches.
6. Operation-specific checks in the order given in section 5.
7. Approval policy: `ALWAYS`, or `OVER_AUTHORITY` when the amount is above the maker role's authority for the currency. A role without an authority entry has zero authority. The request is stored as `PENDING_APPROVAL`; no funds are reserved.
8. Posting.

**Idempotency.** Fingerprint is SHA-256 over operation, user, channel and the canonical payload: keys in one fixed order that each engine chooses, null and blank values omitted, money without superfluous zeros and never rounded, so `100000` equals `100000.00` and `10.005` differs from `10.01`; rates and parameter values are compared as text. A fingerprint never leaves the engine that made it, and the order of the members of a stored payload has no meaning. The record is written in the same database transaction as the effect. Concurrent duplicates wait for the first and then return its result. `POSTED`, `COMPLETED` and `PENDING_APPROVAL` results are stored. `REJECTED` and `FAILED` are not, so the same key may be retried. A read-only lookup by request key (`GET /api/v1/requests/{requestKey}`) returns the stored result to the user who submitted it, and not found otherwise, so a client that lost the response can learn the outcome without submitting again. When the server itself cannot know whether the transaction was committed, because it lost the connection to the database or to the IBM i after the work had been sent, the result is `FAILED` with `OUTCOME_UNKNOWN`. A client treats it like a lost response: it keeps the request key, looks up the stored result and may only repeat the request unchanged. When the connection was missing or lost before the work was sent, nothing happened and the same key may be sent again: the answer is `INTERNAL_ERROR` for the database of the reference engine and `NATIVE_UNAVAILABLE` for the IBM i. A query that cannot reach them ends with the same symbols.

**Atomicity.** Business change, journal, balances, limits, till, idempotency record and success audit commit together or not at all. Rail delivery is the exception: the outgoing journal commits before the synthetic adapter is called. Sandbox faults `AFTER_DEBIT` and `BEFORE_COMMIT` roll the command back and give `FAILED` with `FAULT_INJECTED`. `AFTER_OUTGOING_COMMIT` stops before the adapter call and leaves the order `SENT`; the command is `POSTED`. `BEFORE_COMMIT` also fails a command that would only store an approval request; `AFTER_DEBIT` has no effect on a command that posts nothing. Neither is used with `BATCH_RUN`, which has `failAtStep`.

**Concurrency.** Checks 5 to 8 read the state they decide on after taking its lock, and locks are held until commit. Lock order: request key, business day, approval, payment order or suspense item, branch vault, till, accounts ascending by account number (term deposit, loan, linked and settlement accounts included; a hold or virtual account is protected by the lock of its account and read again under it), customer (cash postings, CIF_UPDATE and every operation that opens an account), number sequence, exception or risk flag, audit. Rates and parameters are read once per attempt without a lock; a change applies to commands that read it after its commit.

- Operations with `financial: true`, also when run by `APPROVE`, hold the business day shared. EOD PRECHECK, CLOSE_DAY, ROLL_DATE and OPEN_DAY take it exclusively, so no posting that saw `OPEN` commits after the day left `OPEN`. RECONCILE takes it exclusively on Db2 for i only, see section 9.
- Unique constraints allow one reversal per journal and one open till per user. A violation gives `ALREADY_REVERSED` or `TILL_ALREADY_OPEN`.
- The journal number is drawn after the account locks, so number order is balance order for every account.
- Every command holds the audit lock shared from the insert of its audit record until commit. AUDIT_SEAL takes it exclusively before reading, so no lower audit number can commit later.
- A deadlock, a lock wait timeout (SQLSTATE 57033 on Db2 for i, 55P03 on PostgreSQL) or a serialization failure is rolled back and retried from the start, at most `retry.maxAttempts` attempts in total with short randomised delay, then `CONCURRENCY_EXHAUSTED`.

**Common account checks.** For a debited account: exists (`ACCOUNT_NOT_FOUND`), kind (`PRODUCT_NOT_ELIGIBLE`), not closed (`ACCOUNT_CLOSED`), restriction not `DEBIT` or `ALL` (`ACCOUNT_RESTRICTED`), not inactive (`ACCOUNT_INACTIVE`), not dormant (`ACCOUNT_DORMANT`). For a credited account: exists, kind, not closed, restriction not `CREDIT` or `ALL`, not dormant (`ACCOUNT_DORMANT`). An inactive account may receive credits and stays inactive until reactivated. With two accounts, both existence checks run first (debit, then credit), then `SAME_ACCOUNT`, then the remaining debit checks, then the remaining credit checks, then `CURRENCY_MISMATCH`, then `AMOUNT_SCALE`, then channel limits, then funds.

**Channel limits.** A rule matches channel and currency, exact operation before `*`. `LIMIT_TXN_EXCEEDED`, then `LIMIT_DAILY_EXCEEDED` where usage is the sum of customer debits (fees excluded) for the account, channel and business date. Reversals do not restore usage. On `WEB`, `MOBILE` and `ATM` a currency without a matching rule gives `LIMIT_TXN_EXCEEDED`. Staff channels have no limits.

**Funds.** `available >= amount + fees`, otherwise `INSUFFICIENT_FUNDS`. There is no overdraft. A fee without an entry for the operation and currency is zero.

**Last customer activity.** Every account line of a journal whose code is `customerInitiated` sets that account's last customer transaction date to the business date.

**Maker-checker.** `APPROVE` checks: approval exists (`APPROVAL_NOT_FOUND`), is pending (`APPROVAL_NOT_PENDING`), checker is not the maker (`SELF_APPROVAL_FORBIDDEN`), checker role is listed for the operation (`AUTHORITY_INSUFFICIENT`), branch scope matches the request's origin branch (`BRANCH_SCOPE`), checker authority covers the amount when the request has one (`AUTHORITY_INSUFFICIENT`). Then checks 5 and 6 run again and the effect is posted with maker and checker. If they fail, the approval stays pending and the error is returned. If the second run gives a higher amount than the request, the checker's authority must cover that amount too (`AUTHORITY_INSUFFICIENT`). The second run and the effect use the maker, channel, origin branch, till and request key of the request. The journal adds the checker; the audit record of `APPROVE` carries the checker's channel and key. The till is the session that was open when the request was made; a till opened later does not replace it. The user who made a payment order cannot approve its resolution either (`SELF_APPROVAL_FORBIDDEN`). The checks for the maker, the order maker and the till owner come before role, branch and authority. The approve result carries the effect's status, reference and result fields. The approval is decided before its journal is posted. Its `decisionReason` is the reason given in REJECT and null in every other case, expiry included. `REJECT` uses the same checks except authority amount and gives `COMPLETED`. Request amounts used for authority: payload amount, payroll total of line amounts without fees, loan principal, FX deal IDR amount, total debited for loan repayment and payoff, the opening amount of a till, the payout total of an account closing, the item amount when a suspense item is credited to an account, and for a reversal the debits outside GL 1900 in the currency of the first debit line; none for hold release, FX rates, order resolution, the return of a suspense item, the reversal of a `GLJ`, account status, term deposit break, GL journal and parameters.

**Queries.** A record without its own symbol gives `NOT_FOUND`. Timestamps in read views are bank local time (Asia/Jakarta); the API adds the offset. A user with `till:operate` but not `till:read` reads only their own tills. A user with `journal:read` but not `approval:read` reads only their own approval requests. Inquiry on customers, accounts and journals is open across branches, because a customer may visit any branch. Postings are open too; account services follow the branch rule in section 5. A list with one entry per currency starts with IDR and goes on ascending by code; a currency without anything to show has no entry. The deposits of a customer are the savings, giro and term deposit accounts that are not closed. An account statement and a GL ledger open with the sum of all lines of earlier business dates and close with the opening plus the lines of the range. The balance of a line in them is the opening plus the lines up to it, in the order of posting. A customer without e-mail address or phone number has null there.

**Journal events.** The timeline of a journal is ascending by time, and clock readings follow the order in which things happen: `REQUESTED`, `APPROVED`, `POSTED`, `RISK_FLAGGED`, `ORDER_SENT`, `ORDER_IN_DOUBT`, `REVERSED`, `ORDER_SETTLED` or `ORDER_REJECTED`. Events with the same time are listed in that order. EXS and the REV of an order are posted before the order gets its final status. `ORDER_IN_DOUBT` stays after the resolution and has the time at which the `RAIL_TIMEOUT` exception was opened. The user of an event is the maker of the request or journal, for `APPROVED` the checker, for a final order status the checker of the ORDER_RESOLVE, and null for an answer of the adapter, for `RISK_FLAGGED`, `ORDER_SENT` and `ORDER_IN_DOUBT`. A reader without `risk:read` sees that a journal was flagged but not by which rule: the detail of the event is null.

**Audit.** Every command outcome adds one append-only audit record. A replay adds a record with the stored status and reference, `replayed` set and its own correlation identifier. A record holds: time, business date, user, role, branch, channel, operation, request key, outcome, error code, reference, correlation identifier and a payload digest (SHA-256 over compact UTF-8 JSON of the payload as received, keys in ascending order of their Unicode code points and null values omitted at every level; null for a body that check 3 cannot read). A command that names no channel of `catalog/channels.json` is recorded with channel `NONE`. Update and delete are refused at database level.

## 5. Operations

- **Branch rule for account services.** For branch-scoped makers the account of ACCOUNT_RESTRICT, ACCOUNT_REACTIVATE, ACCOUNT_CLOSE, HOLD_PLACE, HOLD_RELEASE, VA_OPEN, VA_CLOSE, TD_BREAK and TD_INSTRUCTION must belong to their own branch (`BRANCH_SCOPE`). The check follows directly after the account, hold or virtual account is found.
- **CIF_CREATE / CIF_UPDATE.** Branch must be the user's own branch (`BRANCH_SCOPE`). Update of a missing CIF gives `CUSTOMER_NOT_FOUND`. Status `INACTIVE` needs a customer without open accounts (`CUSTOMER_HAS_ACCOUNTS`). Personal data is synthetic only.
- **ACCOUNT_OPEN.** `CUSTOMER_NOT_FOUND`, `CUSTOMER_INACTIVE`, the payload branch is the user's own branch (`BRANCH_SCOPE`; the customer may belong to any branch), product is savings or giro and supports the currency (`PRODUCT_NOT_ELIGIBLE`). Opens at zero balance; last customer transaction date is the opening date.
- **ACCOUNT_RESTRICT / ACCOUNT_REACTIVATE.** Other account kinds give `PRODUCT_NOT_ELIGIBLE`, closed accounts `ACCOUNT_CLOSED`. Reactivating an account that is neither inactive nor dormant gives `VALIDATION_FAILED`. Reactivation sets the last customer transaction date to the business date and records the reactivation date.
- **ACCOUNT_CLOSE.** Closed, then debit restriction (inactive and dormant accounts may close), then active holds, linked active term deposit, active loan settlement, active virtual account or payment order `SENT` or `IN_DOUBT` (`BALANCE_NOT_ZERO`). Accrued posted interest is paid with tax by the rule in section 6. Without a payout account the resulting total must be zero (`BALANCE_NOT_ZERO`). With one: exists, `SAME_ACCOUNT`, credit checks, `CURRENCY_MISMATCH`. The amount of the request is that total, so `0.00` when nothing is paid out. Closing an account, breaking a term deposit and a `PAYOUT` maturity set accrued and accruedPosted to zero.
- **HOLD_PLACE / HOLD_RELEASE.** Place: account checks as debit but inactive and dormant accounts are allowed, scale, available covers the hold. Release: `HOLD_NOT_FOUND`, also for a released hold. The releasing user is the maker of the request.
- **VA_OPEN / VA_CLOSE.** Open: `ACCOUNT_NOT_FOUND`, branch rule, the remaining credit checks, IDR (`CURRENCY_MISMATCH`). Close: `VA_NOT_FOUND`, also for a closed one, branch rule. The result holds `vaNo`.
- **TILL_OPEN / TILL_CLOSE.** One open till per user. Open: `TILL_ALREADY_OPEN`, scale, then enough vault cash in the branch (GL 1010 IDR), otherwise `VAULT_INSUFFICIENT_CASH`. Close: a `tellerId` other than the acting user names that user's till and needs the permission `till:supervise` (`FORBIDDEN`); then `TILL_NOT_OPEN`, `BRANCH_SCOPE` for a till of another branch, scale. Tills are IDR only. Expected cash is opening plus cash in minus cash out. A difference posts shortage or overage and opens a `CASH_DIFFERENCE` exception, whose source is that journal. Approval of a closing does not use the posting authority: it is needed when the absolute differences of the till owner's sessions on the business date, this one included, exceed `tillDifferenceAuthority` of the maker's role in `catalog/limits.json` (no entry means zero), or when `tellerId` names another user. A closing without a difference never needs approval. The owner of the till cannot decide its closing (`SELF_APPROVAL_FORBIDDEN`). The absolute difference of this closing alone is the request amount, and the checker needs that posting authority. The user who requested the closing is recorded as the one who closed the till.
- **CASH_DEPOSIT / CASH_WITHDRAWAL.** `TILL_NOT_OPEN`, account checks, IDR only (`CURRENCY_MISMATCH`), scale, limits, funds (withdrawal), then `TILL_INSUFFICIENT_CASH`.
- **ATM_WITHDRAWAL.** Account checks, IDR only, scale, limits, funds including fee.
- **TRANSFER_INTERNAL.** Common two-account checks. Same currency only.
- **REVERSAL.** `JOURNAL_NOT_FOUND`, `NOT_REVERSIBLE` (code not reversible), `ALREADY_REVERSED`, only `FINANCE` reverses a `GLJ` and `FINANCE` reverses nothing else (`FORBIDDEN`), `BRANCH_SCOPE` (branch-scoped maker and other origin branch), cash journals (`DEP` and `WDL`) only on their own business date while the original till session is open, `BIL` and `QRP` only on their own business date (`NOT_REVERSIBLE`), no customer account of the journal closed (`ACCOUNT_CLOSED`), accounts to be debited with sufficient available balance (`INSUFFICIENT_FUNDS`), cash till sufficiency, and for a `GLJ` the vault rule of GL_JOURNAL. Restrictions, inactivity and dormancy do not block a reversal. Cash reversals update the original till. The reversal of a `GLJ` is approved or rejected only by `FINANCE`, and `FINANCE` decides no other reversal (`AUTHORITY_INSUFFICIENT`).
- **VA_PAYMENT.** `VA_NOT_FOUND`, also for a closed virtual account, then two-account checks against the target account.
- **BILL_PAYMENT.** `BILLER_NOT_FOUND`, debit checks, IDR only, scale, limits, funds including fee.
- **PAYROLL_BATCH.** 1 to 500 lines (`VALIDATION_FAILED`), each amount valid (`AMOUNT_INVALID`). All or nothing: the first failing line rejects the batch. Debit checks on the source, then per line in order: exists, `SAME_ACCOUNT`, credit checks, currency, scale. Then funds including fees.
- **QRIS_PAYMENT.** `MERCHANT_NOT_FOUND`, debit checks, IDR only, scale, `RAIL_AMOUNT_RANGE`, limits, funds.
- **EXTERNAL_TRANSFER.** Debit checks, IDR only, scale, `RAIL_AMOUNT_RANGE`, limits, funds including fee. Post EXO and create an order. The synthetic adapter decides by the destination account suffix: `999` rejected (REV of EXO, order `REJECTED`), `888` timeout (order `IN_DOUBT`, `RAIL_TIMEOUT` exception), anything else accepted (EXS, order `SETTLED`). The command status is `POSTED`, its reference is the EXO reference and `result` has `orderId` and `orderStatus`.
- **Adapter answer.** It is applied in a second transaction that holds the business day shared and locks the order. It posts EXS or REV, sets the order status and updates the stored result of the command that posted the EXO, which is the `APPROVE` command for an approved transfer, but only when the day is `OPEN` and the order is still `SENT`. Otherwise the answer is stored as the adapter message of the order and nothing is posted; an answer that contradicts a resolution already made opens a `RAIL_MISMATCH` exception. If the second transaction cannot commit, the order stays `SENT` and the command is `POSTED` with `orderStatus` `SENT`. EOD PRECHECK turns every `SENT` order into `IN_DOUBT` with a `RAIL_TIMEOUT` exception in the same transaction that moves the day to `CLOSING`. There is no sweep at engine start. A `RAIL_TIMEOUT` exception belongs to the head office branch and has the amount of the order; its source is the order. The adapter message holds what the adapter reported, a timeout included, and is null before that. ORDER_RESOLVE does not change it. An EXS or REV caused by the adapter keeps maker, checker, channel, request key and origin branch of the EXO. ORDER_RESOLVE and the EOD sweep do not change stored results.
- **ORDER_RESOLVE.** `ORDER_NOT_FOUND`, the user who made the order cannot resolve it (`SELF_APPROVAL_FORBIDDEN`), `ORDER_NOT_IN_DOUBT` unless the order is `SENT` or `IN_DOUBT`. A rejected outcome applies the closed-account check of REVERSAL. Settled posts EXS, rejected posts REV of the EXO. The matching exception is resolved without a note. The reference is that journal. `REJECTED` also accepts a `SETTLED` order with an open `RAIL_MISMATCH` exception: it posts the REV of the EXS and then the REV of the EXO, which is the reference.
- **INCOMING_CREDIT.** Amount scale IDR, rail range is not applied. The account is checked in this order: exists, kind, IDR (`CURRENCY_MISMATCH`), then the remaining credit checks, so a currency that can never fit is named before a state that can change. When it passes: EXI. Otherwise SUS and an open suspense item with the symbol of the first failed check as reason. Status is `POSTED` in both cases.
- **SUSPENSE_RESOLVE.** `SUSPENSE_NOT_OPEN` when missing or closed. `CREDIT_ACCOUNT` without `accountNo` gives `VALIDATION_FAILED`, checked after the item. The account passes credit checks and is IDR.
- **TD_OPEN.** Debit checks on the source, product is a term deposit (`PRODUCT_NOT_ELIGIBLE`), IDR, scale, at least the minimum placement (`AMOUNT_INVALID`), funds. The term deposit account belongs to the source's customer and branch. Start is the business date, maturity is start plus the term in months, clamped to month end. The rate is fixed at placement. The linked account is the source.
- **TD_BREAK.** `ACCOUNT_NOT_FOUND`, branch rule, `TD_NOT_ACTIVE` (also for an account of another kind). Accrued interest is forfeited and principal returns to the linked account.
- **TD_INSTRUCTION.** Same checks as TD_BREAK. Replaces the maturity instruction of the running cycle. The result holds `accountNo`.
- **LOAN_ORIGINATE.** `CUSTOMER_NOT_FOUND`, `CUSTOMER_INACTIVE`, product is a loan, settlement account exists, belongs to the customer (`PRODUCT_NOT_ELIGIBLE`), passes credit checks, has no debit restriction (`ACCOUNT_RESTRICTED`) and is IDR, scale, principal and term within the product range (`LOAN_TERMS_INVALID`), own branch of the settlement account for branch-scoped makers (`BRANCH_SCOPE`). The loan account opens at the settlement account's branch.
- **LOAN_REPAY.** `ACCOUNT_NOT_FOUND`, `LOAN_NOT_ACTIVE` (also for an account of another kind), `NO_INSTALMENT_DUE`, debit checks on the source, IDR, funds. Pays the oldest due instalment in full, including penalty.
- **LOAN_PAYOFF.** `ACCOUNT_NOT_FOUND`, `LOAN_NOT_ACTIVE`, debit checks, IDR, funds. See section 7.
- **FX_DEAL.** Existence of both accounts, `SAME_ACCOUNT`, debit then credit checks, exactly one side IDR (`FX_PAIR_UNSUPPORTED`), scale in the foreign currency, usable rate (`FX_RATE_UNAVAILABLE`), funds. The usable rate is the latest dated on or before the business date and at most `fx.rate.maxAgeDays` old. Customer sells foreign at the bank's buy rate, buys foreign at the sell rate. `idr = round(foreignAmount * rate)`.
- **FX_RATE_SET.** Known currency other than IDR, rate date not after the business date, `buy`, `mid` and `sell` plain decimals above zero and at most `999999999.999999` with at most 6 decimals as written, and `buy <= mid <= sell` (`VALIDATION_FAILED`). Applies on approval and replaces the rate of that currency and date for later deals.
- **GL_JOURNAL.** Two to 500 lines (`VALIDATION_FAILED`), amounts, branch and currency known (`VALIDATION_FAILED`), GL exists and is `manual` (`GL_ACCOUNT_INVALID`), balanced per currency (`UNBALANCED_JOURNAL`), scale, and no net credit of GL 1010 above the vault cash of the branch and currency (`VAULT_INSUFFICIENT_CASH`). Tax remittance, biller settlement and funding of the settlement accounts are manual journals, for example D 2200, C 1130.
- **RECONCILE.** Runs the checks in section 9 and returns them.
- **EXCEPTION_RESOLVE / RISK_DISPOSITION.** Only open items (`EXCEPTION_NOT_OPEN`, `RISK_FLAG_NOT_OPEN`). The note is kept as entered.
- **PARAMETER_UPDATE.** Known key and a value valid for its type (`VALIDATION_FAILED`): `RATE` is a plain decimal from 0 to 100 with at most 6 decimals, `INTEGER` is 1 to 9 digits within the `min` and `max` of the parameter, `MONEY_IDR` is a plain decimal of at most `999999999999.99` that fits the IDR posting scale. Applies on approval.

## 6. Interest, tax and fees

**Recognition.** These are sandbox simplifications. Deposit interest accrues to the next business date, also across a month or year end, so days of the next period are recognised in the closing one. Loan interest is income when an instalment falls due, or at payoff for the days since then; it is not accrued daily, continues while a loan is overdue, and no impairment is booked. The provision fee is income at disbursement. GL 1300 and 1310 are not revalued, so the dealing margin and exchange differences stay in the position.

- **Savings and giro accrual** (EOD). For every non-closed transactional account with positive ledger balance: rate is the highest tier whose minimum balance is at or below the ledger balance and applies to the whole balance; `days` is the calendar days from the business date to the next business date. `accrued += round6(balance * rate * days / 36500)`. Then `newPosted = round(accrued)`, `delta = newPosted - accruedPosted`, `accruedPosted = newPosted`. Deltas are summed per branch and currency into one ACS journal. Because the posted figure is the rounded running total, payable equals what is later capitalised and no residue accumulates in the GL.
- **Capitalisation** (EOM), ascending by account. `gross = accruedPosted`, `tax`, INC journal, then accrued and accruedPosted reset to zero. The unposted fraction, at most half a posting unit, is dropped.
- **Tax.** `round(gross * tax.interest.ratePercent / 100)`. Exempt when the account is IDR and its ledger balance before capitalisation (or the term deposit principal) is at or below `tax.interest.exemptUpTo`. Non-IDR interest is always taxed. Per-account evaluation is a simplification.
- **Monthly fee** (EOM, after capitalisation), ascending by account, active accounts only: `min(fee, max(available, 0))`.
- **Term deposit accrual** (EOD) is computed from the start, not incrementally: `elapsed = min(next business date, maturity) - start` in days, `accrued = round6(principal * rate * elapsed / 36500)`, then the same posted-delta rule into ACT journals. At maturity the posted figure therefore equals the contractual interest.
- **Maturity** (SOD), ascending by account, for active term deposits with maturity on or before the business date. `gross = accruedPosted`. `PAYOUT`: interest and principal to the linked account, deposit closed with status `MATURED`. `ROLLOVER_PRINCIPAL`: interest to the linked account. `ROLLOVER_ALL`: net interest is added to the principal. Each deposit matures at most once per start of day; a further overdue cycle accrues at the next end of day. Rollovers restart from the previous maturity date with the product's current rate and term and zero accrual. System postings ignore restrictions, inactivity and dormancy.

## 7. Loans

- `i = round12(rate / 1200)`. `f = 1`, repeated `n` times `f = round12(f * (1 + i))`. `payment = round(round6(principal * i * f) / (f - 1))`. For a zero rate, `payment = round(principal / n)`.
- Instalment `k`: `interest = round(outstanding * i)`, `principal = payment - interest`. The last instalment takes the remaining principal. Due date is the start plus `k` months, clamped to month end.
- Provision fee is `round(principal * provisionFeeRate / 100)`.
- Instalment states: `SCHEDULED`, `DUE`, `PAID`, `CANCELLED`. At SOD each scheduled instalment with due date on or before the business date becomes `DUE`, records the recognition date and posts LNI, ascending by loan and number.
- At EOD each due instalment, ascending by loan and number, is collected from the settlement account when that account is active, has no debit restriction and has enough available balance. Otherwise it stays due and collection stops for that loan, so a later instalment is never paid before an earlier one.
- Penalty at collection is `round((principal + interest) * penaltyRate * days / 36500)` with `days` from the recognition date to the business date.
- Payoff: principal is the whole outstanding balance. Interest due and penalties cover due instalments. Accrued interest is `round(scheduledPrincipal * rate * days / 36500)`, where `scheduledPrincipal` is the principal of instalments still scheduled and `days` runs from the due date of the last recognised instalment, or the start date, to the business date (not below zero). Due instalments become paid and scheduled ones cancelled. A loan with nothing outstanding closes with its account.

## 8. Business dates and batch

Bank-wide day state: business date plus `OPEN`, `CLOSING`, `CLOSED` or `OPENING`. A business day is not a weekend and not listed in `catalog/calendar.json`. After the last covered date only weekends are excluded. The wall clock never decides a business date.

| Kind | Steps in order |
| --- | --- |
| EOD | PRECHECK, EXPIRE_APPROVALS, LOAN_AUTODEBIT, SAVINGS_ACCRUAL, TD_ACCRUAL, DORMANCY, RECONCILE, GL_SNAPSHOT, AUDIT_SEAL, CLOSE_DAY |
| EOM | PRECHECK, INTEREST_CAPITALISATION, MONTHLY_FEE, RECONCILE, GL_SNAPSHOT |
| EOY | PRECHECK, PL_CLOSE, RECONCILE, GL_SNAPSHOT |
| SOD | PRECHECK, ROLL_DATE, TD_MATURITY, LOAN_DUE, OPEN_DAY |

- Sequence for business date D: EOD(D), then EOM(D) when D is the last business day of its month, then EOY(D) when it is the last of its year, then SOD(next business date).
- EOD, EOM and EOY take the current business date. SOD takes the next business date. Not a business day, or not the expected date: `NOT_BUSINESS_DAY`. Predecessor missing, or EOM and EOY on a date that is not a period end: `BATCH_SEQUENCE`. Completed already: `BATCH_ALREADY_COMPLETED`. These checks run in this order: completed, resume, valid date, sequence. Resume: an unfinished run of the same kind and date continues and skips the date and sequence checks. One run exists per kind and business date; a restart keeps its identifier and raises its attempt count. The predecessor of EOD is an open day: any state other than `OPEN` gives `BATCH_SEQUENCE` unless an unfinished EOD run for the date exists.
- EXPIRE_APPROVALS sets every pending approval to `EXPIRED`.
- Each step records in `itemCount` how many records it handled, also when they led to no journal, and in `journalCount` how many journals it posted. PRECHECK counts the business day and the payment orders it turns into `IN_DOUBT`; ROLL_DATE, OPEN_DAY and CLOSE_DAY the business day; EXPIRE_APPROVALS the approvals that expire; LOAN_AUTODEBIT the instalments collected; SAVINGS_ACCRUAL the accounts with a positive ledger balance; TD_ACCRUAL the active deposits; DORMANCY the accounts whose status changes; RECONCILE the checks; GL_SNAPSHOT the rows stored; AUDIT_SEAL the records sealed; INTEREST_CAPITALISATION the accounts with accrued interest; MONTHLY_FEE the active accounts whose product has a fee, also when nothing could be charged; PL_CLOSE the income and expense balances closed; TD_MATURITY the deposits that mature; LOAN_DUE the instalments that fall due. A step that did not complete keeps the figures of what it committed.
- Batch journals per branch and currency are created by branch ascending, then currency ascending.
- EOD PRECHECK requires all tills closed (`TILLS_STILL_OPEN`; the command is rejected and the day stays open) and moves the day to `CLOSING`. CLOSE_DAY moves it to `CLOSED`. ROLL_DATE sets the new date with `OPENING`; OPEN_DAY sets `OPEN`.
- One batch command executes at a time. It holds an exclusive run lock across all step commits (an advisory lock of a transaction of its own on PostgreSQL, an object lock on IBM i). Another `BATCH_RUN` meanwhile, a duplicate included, gives `BATCH_SEQUENCE`. A run left `RUNNING` by a stopped process no longer holds the lock and is resumed.
- A failed step gives `FAILED` with `BATCH_STEP_FAILED`. A restart skips completed steps and resumes at the failed one. Effects, their markers and the step record commit together, so a repeat never posts twice. SAVINGS_ACCRUAL, TD_ACCRUAL and PL_CLOSE commit per branch and currency: all accounts of the group with their single journal. Markers: accrual per account and date; capitalisation and monthly fee per account and month; instalment state; maturity cycle; year-end close per branch, currency and year. The idempotency record of `BATCH_RUN` is written when the run completes.
- `failAtStep` is a sandbox fault: the named step fails before its own work commits. It is refused with `VALIDATION_FAILED` in check 3 when the step does not belong to the kind or the sandbox controls are off.
- DORMANCY looks at the day number of the business date for active and inactive transactional accounts, where the last customer transaction date is day 1: a number above `dormantAfterDays` sets `DORMANT`, otherwise above `inactiveAfterDays` sets `INACTIVE`. The transaction code alone decides activity: interest, tax and fees do not count, a loan collection (`LNR`) does.
- GL_SNAPSHOT stores the closing balance per date, batch kind, branch, GL and currency. A balance of zero is not stored. AUDIT_SEAL stores a SHA-256 over all audit records not yet covered by a seal, in ascending order, chained to the previous seal. The sealed text is the previous digest (empty for the first seal), a line feed, and then one line per record: compact JSON of the `V_AUDIT` columns in lower case, keys in the order of the payload digest, null values omitted, numbers and dates as on the wire, flags as `"Y"` or `"N"`, every line but the last ended by a line feed. The text is UTF-8 and escapes only what JSON requires. A seal is verified by the engine that wrote it: the records hold clock times, so digests are not compared between engines. Records written after the step belong to the next seal.
- PL_CLOSE moves income and expense balances to `3020` per branch and currency.

## 9. Reconciliation

| Check | Rule |
| --- | --- |
| TRIAL_BALANCE | debits equal credits per currency, and per branch and currency |
| INTERBRANCH | GL 1900 nets to zero per currency across branches |
| SUBLEDGER | sum of account balances per branch, control GL and currency equals the GL |
| TILL | sum of open till positions per branch equals GL 1020 |
| INTEREST_PAYABLE | sum of accruedPosted per branch and currency equals GL 2100 |
| LOAN_INTEREST | interest of due instalments per branch equals GL 1210 |
| CLEARING | amount of `SENT` and `IN_DOUBT` orders equals GL 2310 |
| SUSPENSE | open suspense items equal GL 2300 |

Each check returns `PASS` or `FAIL` with the difference: the sum of the absolute differences of its groups, without currency conversion. The groups of TRIAL_BALANCE are branch and currency, which includes the balance per currency. A failing check opens one exception per check and business date. The exception type is the check name, for example `TRIAL_BALANCE`, and its source is the reconciliation run. A failing check does not fail the RECONCILE step. RECONCILE reads one consistent state: a repeatable read snapshot on PostgreSQL, the exclusive business day lock on Db2 for i, whose isolation levels give no snapshot across tables.

## 10. Risk flags

Flags never block a posting. They are created with the posting, at most one per rule and journal.

| Rule | Condition |
| --- | --- |
| R01_LARGE_CASH | cash deposit or withdrawal at or above `risk.largeCash.idr` |
| R02_STRUCTURING | the customer's total of cash deposits, or separately of cash withdrawals, for the business date reaches the threshold while every single cash journal in that total is below it |
| R03_VELOCITY | the account's customer-initiated debit journals for the business date reach `risk.velocity.count` |
| R04_REACTIVATED | debit at or above `risk.reactivated.idr` on the business date the account was reactivated |
| R05_HIGH_RISK_CIF | customer rated `HIGH` debits at or above `risk.highRiskCif.idr` |

R01 and R02 look at `DEP` and `WDL`. R03 to R05 look at customer-initiated codes and transactional accounts, with the sum of the account's debit lines in the journal, fees included. Seeded journals of the business date count. Every journal that meets a condition is flagged, also after the threshold was first reached. The amount of a flag is the cash of the journal for R01, the total of the business date for R02 and the debits of the account in the journal, in its currency, for R03 to R05. R01, R02, R04 and R05 look at IDR amounts only; R03 counts journals of any currency. Reversed journals still count, because a reversal does not remove the original event. R02 is evaluated under the lock of the customer record, which `DEP` and `WDL` postings take after their account locks. The threshold for large cash is inspired by the public cash transaction reporting threshold and is not a reporting implementation.

## 11. Normalised state and parity

Engines are compared on a normalised document (`schema/normalised-state.schema.json`): per step status, error code, error field, replay flag, business dates of the envelope and of the audit record, and names of the result fields; journals created after the seed labelled `J1..Jn` in creation order with lines sorted by branch, GL, account number (null first), currency, `drCr` (`C` before `D`) and amount ascending, transaction code, business date, narrative and `reversalOf` label; account ledger, available, lifecycle and restriction; GL balances per branch, GL and currency (debit minus credit, zero rows omitted); term deposits, loans and instalments that differ from the seed; batch runs with the attempts of the run and the item and journal count of each step; open items; business day. References, timestamps, durations, message text and explanations are excluded. Money is compared as exact decimal text with two decimals.

A step with `"repeat": n` submits n commands. `"distinctKeys": true` appends `-1..-n` to the request key. Engines that can run in parallel must do so with at least 16 workers. The normalised step holds counts and its journals are compared as a set. A step may carry `"fault"`: the sandbox fault is armed for that command only, so it is not combined with `repeat`. Each repeated command counts under one key: `STATUS:replayed`, `STATUS:SYMBOL` or `STATUS`.

A term deposit or loan is listed when it is new or when a field of its schema entry differs from the seed; accrual alone does not list it. Anchors describe the state after the last step.

`seedOverrides.businessDate` moves only the open business day, whose previous business date becomes the business day before it, and records no batch run. It must be a business day of the calendar and not before 2026-01-02, when the seeded term deposit starts; any other date is `VALIDATION_FAILED`. Seeded accounts, activity dates, term deposits, loans, tills, rates and journals keep their dates. When that makes an accrual difference negative, the two lines of the journal change sides. The seed carries no savings accrual for the days before its business date, so the first month end capitalises only the days since then.

Every normalised document names the engine and its provenance: `ORACLE`, `SIMULATION`, `REFERENCE` or `NATIVE`. A missing engine is reported as pending and never filled in from another one.

## 12. Execution modes

| Mode | Engine | Claim it can support |
| --- | --- | --- |
| `SIMULATION` | TypeScript in the browser, sequential, in memory | interaction and rule parity only |
| `REFERENCE` | Java and PostgreSQL on the local machine | database behaviour of the reference engine |
| `NATIVE` | RPG service programs and Db2 for i through JTOpen | native behaviour, only with captured IBM i evidence |

The server runs exactly one engine, chosen at startup. In native mode an unreachable or incomplete IBM i service returns `NATIVE_UNAVAILABLE` or `NATIVE_OPERATION_UNSUPPORTED`, health reports down, and no other engine is called. Every answer names the mode in the header `X-Nexus-Execution-Mode`.
