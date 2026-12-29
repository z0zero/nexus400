# Data model

Nexus400 has one data model in two databases. The reference engine writes to PostgreSQL 17, the native engine to Db2 for i.
Customers, accounts, journals, approvals and batch runs have the same tables in both. The browser simulation has no database:
its state lives in the page of the browser.

The scripts are the source of the model. PostgreSQL is built by the
[Flyway migrations](../server/src/main/resources/db/migration), Db2 for i by the
[DDL files](../native/ibmi/qsqlsrc) in the order of [install-order.txt](../native/ibmi/qsqlsrc/install-order.txt). The lists
between the comments `list` and `end` in this document are written by `node tools/schema/tables.mjs`, and
`node tools/schema/tables.mjs --check` fails when a script and a list differ.

The PostgreSQL schema is created and tested on PostgreSQL 17. The DDL for Db2 for i has never run on an IBM i. Tools check
it, and the [stand-in](../tools/rpgrun/README.md) loads a translation of it into PostgreSQL. [evidence.md](evidence.md) says
what that means for each requirement.

## The core of the model

```mermaid
erDiagram
    CUSTOMER ||--o{ ACCOUNT : owns
    PRODUCT ||--o{ ACCOUNT : "sets the terms"
    ACCOUNT ||--o{ ACCOUNT_HOLD : blocks
    ACCOUNT ||--o| TERM_DEPOSIT : "is a deposit"
    ACCOUNT ||--o| LOAN : "is a loan"
    LOAN ||--|{ LOAN_INSTALMENT : schedules
    ACCOUNT ||--o{ JOURNAL_LINE : "moves the balance"
    JOURNAL ||--|{ JOURNAL_LINE : contains
    GL_ACCOUNT ||--o{ JOURNAL_LINE : classifies
    JOURNAL |o--o| JOURNAL : reverses
    APPROVAL |o--o{ JOURNAL : "is posted as"
    TILL |o--o{ JOURNAL : "handles the cash"
    JOURNAL ||--o| PAYMENT_ORDER : sends
    JOURNAL ||--o| SUSPENSE_ITEM : parks
    JOURNAL ||--o{ RISK_FLAG : raises
```

A journal is one business transaction. Its lines are the only way in which money moves. The balance in `account` is a running
total of the lines of that account, kept in the same transaction, and the reconciliation compares the two.

## Tables in both databases

Each group below is one migration.

<!-- list: tables -->

[V1__reference_data.sql](../server/src/main/resources/db/migration/V1__reference_data.sql)

| Table | Holds | Primary key | Db2 system name |
| --- | --- | --- | --- |
| `branch` | Branches | `code` | `BRANCH` |
| `currency` | Currencies and their posting scale | `code` | `CURRENCY` |
| `gl_account` | General ledger accounts | `code` | `GL_ACCOUNT` |
| `txn_code` | Transaction codes | `code` | `TXN_CODE` |
| `product` | Deposit and loan products | `code` | `PRODUCT` |
| `parameter` | See below | `parameter_key` | none |
| `app_user` | Synthetic application users | `user_id` | `APP_USER` |
| `business_day` | Bank-wide business day | `id` | `BUSDAY` |
| `fx_rate` | Synthetic FX rates | `currency`, `rate_date` | `FX_RATE` |
| `biller` | Synthetic billers | `biller_code` | `BILLER` |
| `merchant` | Synthetic QRIS merchants | `merchant_id` | `MERCHANT` |
| `number_series` | Gap-free numbers per branch and class | `series` | `NUMSERIES` |

[V2__customers_and_accounts.sql](../server/src/main/resources/db/migration/V2__customers_and_accounts.sql)

| Table | Holds | Primary key | Db2 system name |
| --- | --- | --- | --- |
| `customer` | Synthetic customer files | `cif_no` | `CUSTOMER` |
| `account` | Customer accounts and balances | `account_no` | `ACCOUNT` |
| `account_hold` | Holds on accounts | `hold_id` | `ACCTHOLD` |
| `virtual_account` | Virtual accounts | `va_no` | `VIRTACCT` |
| `channel_usage` | Customer debits per channel and date | `account_no`, `channel`, `business_date` | `CHNUSAGE` |

[V3__commands.sql](../server/src/main/resources/db/migration/V3__commands.sql)

| Table | Holds | Primary key | Db2 system name |
| --- | --- | --- | --- |
| `idempotency_record` | Stored results by request key | `request_key` | `IDEMREC` |
| `till` | Teller cash positions | `till_id` | `TILL` |
| `approval` | Maker-checker requests | `approval_id` | `APPROVAL` |
| `audit_log` | Append-only audit trail | `audit_no` | `AUDIT_LOG` |
| `audit_seal` | Chained digests of the audit trail | `business_date` | `AUDIT_SEAL` |

[V4__ledger.sql](../server/src/main/resources/db/migration/V4__ledger.sql)

| Table | Holds | Primary key | Db2 system name |
| --- | --- | --- | --- |
| `journal` | Posted journals | `journal_no` | `JOURNAL` |
| `journal_line` | Lines of posted journals | `journal_no`, `line_no` | `JRNLINE` |

[V5__products_and_payments.sql](../server/src/main/resources/db/migration/V5__products_and_payments.sql)

| Table | Holds | Primary key | Db2 system name |
| --- | --- | --- | --- |
| `term_deposit` | Term deposits | `account_no` | `TERMDEP` |
| `term_deposit_cycle` | Finished term deposit cycles | `account_no`, `maturity_date` | `TDCYCLE` |
| `loan` | Annuity loans | `account_no` | `LOAN` |
| `loan_instalment` | Loan instalments | `account_no`, `instalment_no` | `LOANINST` |
| `interest_accrual` | Daily interest accruals | `account_no`, `accrual_date` | `INTACCR` |
| `interest_capitalisation` | Interest capitalisations | `account_no`, `period_end` | `INTCAP` |
| `monthly_fee` | Monthly account fees | `account_no`, `period_end` | `MTHFEE` |
| `payment_order` | Outgoing rail orders | `order_id` | `PAYORDER` |
| `suspense_item` | Incoming credits held in suspense | `suspense_id` | `SUSPITEM` |

[V6__batch_and_control.sql](../server/src/main/resources/db/migration/V6__batch_and_control.sql)

| Table | Holds | Primary key | Db2 system name |
| --- | --- | --- | --- |
| `batch_run` | Batch runs | `run_id` | `BATCH_RUN` |
| `batch_step` | Batch steps | `run_id`, `step_no` | `BATCH_STEP` |
| `gl_snapshot` | Closing GL balances | `business_date`, `batch_kind`, `branch_code`, `gl_code`, `currency` | `GLSNAP` |
| `year_end_close` | Year-end closing journals | `business_date`, `branch_code`, `currency` | `YECLOSE` |
| `recon_run` | Reconciliation runs | `recon_id` | `RECON_RUN` |
| `recon_check` | Reconciliation checks | `recon_id`, `check_no` | `RECCHECK` |
| `exception_item` | Reconciliation exceptions | `exception_id` | `EXCITEM` |
| `risk_flag` | Risk flags | `flag_id` | `RISK_FLAG` |

<!-- end -->

`sandbox_seed` is created by [R__sandbox_truncate.sql](../server/src/main/resources/db/sandbox/R__sandbox_truncate.sql) and
exists only in a PostgreSQL sandbox. It remembers the last journal of the seed.

## Tables only in Db2 for i

The Java server reads the catalogues of the contract from its resources: roles, limits, fees, rails, holidays, product terms
and error texts. RPG programs read them from tables, which the build fills from the same catalogue files. That explains most of
the following tables. Three others, `request_lock`, `vault_lock` and `audit_lock`, are rows to lock. PostgreSQL uses advisory
locks and a table lock for the same purpose. [ADR 0007](adr/0007-lock-order-and-bounded-retry.md) has the order of the locks.

`bank_parameter` is the counterpart of `parameter` in PostgreSQL.

<!-- list: native-tables -->

| Table | Holds | Primary key | Db2 system name |
| --- | --- | --- | --- |
| `channel` | Command channels | `code` | `CHANNEL` |
| `app_role` | Application roles | `code` | `APP_ROLE` |
| `role_permission` | Permissions per role | `role_code`, `permission_code` | `ROLEPERM` |
| `role_authority` | Amount authority per role and currency | `role_code`, `currency` | `ROLEAUTH` |
| `till_difference_authority` | Till differences closed without approval | `role_code` | `TILLDIFAUT` |
| `operation` | Command operations | `code` | `OPERATION` |
| `operation_approver` | Roles that may approve an operation | `operation`, `role_code` | `OPAPPROVER` |
| `operation_channel` | Service channels per operation | `operation`, `channel` | `OPCHANNEL` |
| `operation_field` | Payload fields per operation | `operation`, `parent_name`, `field_name` | `OPFIELD` |
| `error_message` | Error symbols and texts | `symbol` | `ERRMSG` |
| `holiday` | Days without banking business | `holiday_date` | `HOLIDAY` |
| `product_currency` | Currencies a product supports | `product_code`, `currency` | `PRODCCY` |
| `product_rate_tier` | Interest tiers of savings and giro products | `product_code`, `min_balance` | `PRODTIER` |
| `channel_limit` | Amount limits per channel | `channel`, `operation`, `currency` | `CHNLIMIT` |
| `rail` | Payment rails (synthetic) | `code` | `RAIL` |
| `service_fee` | Service fees | `fee_code`, `currency` | `SVCFEE` |
| `bank_parameter` | Adjustable parameters | `parameter_key` | `BANKPARM` |
| `ibmi_profile` | IBM i profile to application user | `profile_name` | `IBMIPROF` |
| `request_lock` | Serialisation points for request keys | `bucket_no` | `REQLOCK` |
| `vault_lock` | Serialisation points for vault cash | `branch_code` | `VAULT_LOCK` |
| `audit_lock` | Serialisation point for the audit seal | `id` | `AUDIT_LOCK` |
| `recon_ledger` | Work table of a running reconciliation | `branch_code`, `gl_code`, `currency` | `RECONLEDG` |

<!-- end -->

## Columns with different names

Most columns have the same name on both sides. In the pairs `type` and `customer_type`, `state` and `day_state`, `kind` and
`batch_kind`, `days` and `elapsed_days`, `result` and `result_json`, `payload` and `payload_json`, `summary` and `summary_text`,
`closing_balance` and `net_debit` only the name differs. The views give both the same name again.

<!-- list: columns -->

| Table | Only in PostgreSQL | Only in Db2 for i |
| --- | --- | --- |
| `product` | - | `monthly_fee`, `inactive_after_days`, `dormant_after_days`, `term_months`, `min_placement`, `rate`, `min_principal`, `max_principal`, `min_term_months`, `max_term_months`, `penalty_rate`, `provision_fee_rate` |
| `app_user` | `password_hash` | - |
| `business_day` | `state` | `day_state` |
| `customer` | `type` | `customer_type` |
| `idempotency_record` | `result` | `result_json` |
| `till` | - | `closed_on` |
| `approval` | `approver_roles`, `barred_checker`, `payload`, `summary` | `payload_json`, `summary_text` |
| `journal` | `posting_xid` | - |
| `interest_accrual` | `days` | `elapsed_days` |
| `payment_order` | `maker` | - |
| `batch_run` | `kind` | `batch_kind` |
| `gl_snapshot` | `closing_balance` | `net_debit` |
| `exception_item` | `type` | `exception_type` |

<!-- end -->

- `app_user.password_hash` exists only in PostgreSQL. Db2 for i holds no password of a user of the application, see
  [native mode](../server/docs/native-mode.md).
- `journal.posting_xid` ties the lines to the transaction that writes the header. Db2 for i closes a journal by its announced
  number of lines instead.
- The terms on `product` come from the catalogue in the Java engine.

Db2 for i limits system names to ten characters. Long names therefore have a short one as well: the table `JOURNAL_LINE` is the
object `JRNLINE`, the column `business_date` is `BUSDATE`. SQL uses the long names, RPG file and object commands the short ones.

## Money and rates

No column that holds money, a rate or an accrual is a floating-point type. A script error stops the list below when the two
databases give a column another scale.

<!-- list: scales -->

| Precision and scale | Columns in PostgreSQL |
| --- | --- |
| `(19,2)` | every amount and balance, 33 columns |
| `(15,6)` | `fx_rate.buy_rate`, `fx_rate.mid_rate`, `fx_rate.sell_rate` |
| `(19,6)` | `account.accrued_interest`, `interest_accrual.accrued` |
| `(9,6)` | `term_deposit.rate`, `loan.rate`, `loan.penalty_rate`, `interest_accrual.rate` |

<!-- end -->

Rupiah amounts have two decimals in storage and are always whole numbers. The posting scale of a currency is in `currency`,
and [SPEC.md, section 1](../contracts/SPEC.md) has the rules for rounding. Db2 for i writes `decimal` where PostgreSQL writes
`numeric`. Text on Db2 for i that may hold any character has `ccsid 1208`, which is UTF-8.

## What protects the books

The engines check every rule before they write. The databases check the rules that must never break once more, so that a defect
in an engine cannot store a wrong journal.

| Rule | How the databases enforce it |
| --- | --- |
| A journal balances per branch and currency and has the announced number of lines. | PostgreSQL verifies at commit with a deferred constraint trigger. Db2 for i has no deferred constraints and verifies when the last announced line arrives. |
| A posted journal takes no further line. | PostgreSQL compares the transaction of the header. Both compare the line number with the announced count. |
| Journals, their lines, the audit log and its seals are never changed or deleted. | Triggers refuse update and delete. PostgreSQL also refuses truncate. |
| A line names an account only together with the branch, the control account and the currency of that account. | Foreign key over four columns to `account_posting_identity`. |
| No customer account is overdrawn. A closed account is empty. | Check constraints on `account`. |
| A journal is reversed at most once, and only a reversal names another journal. | Unique column `reversal_of` and a check constraint. |
| The checker is not the maker. | Check constraints on `approval` and `journal`. |
| A request key has one stored result and at most one approval request. | Primary key of `idempotency_record`, unique key of `approval`. |
| Interest, capitalisation, fee and maturity are posted once per account and date. | Primary keys of `interest_accrual`, `interest_capitalisation`, `monthly_fee` and `term_deposit_cycle`. |
| A batch runs once per kind and business date. | Unique key `batch_run_once`. PostgreSQL also refuses changes to a completed run or step. |

<!-- list: triggers -->

| Table | PostgreSQL | Db2 for i |
| --- | --- | --- |
| `journal` | `journal_append_only` before update or delete<br>`journal_no_truncate` before truncate<br>`journal_balanced` after insert | `JRNNOCHG` before update or delete |
| `journal_line` | `journal_line_append_only` before update or delete<br>`journal_line_no_truncate` before truncate<br>`journal_line_admission` before insert | `JRNLADMIT` before insert<br>`JRNLCHECK` after insert<br>`JRNLNOCHG` before update or delete |
| `audit_log` | `audit_log_append_only` before update or delete<br>`audit_log_no_truncate` before truncate | `AUDNOCHG` before update or delete |
| `audit_seal` | `audit_seal_append_only` before update or delete<br>`audit_seal_no_truncate` before truncate | `SEALNOCHG` before update or delete |
| `batch_step` | `batch_step_history` before update | - |
| `batch_run` | `batch_run_history` before update | - |

<!-- end -->

A trigger cannot stop the owner of a table. The programs therefore do not work as the owner:

- **PostgreSQL.** The migrations run with the owner role. The server signs in as a member of `nexus_engine`, which may insert
  into the append-only tables and update only the named columns of the others.
  [V8](../server/src/main/resources/db/migration/V8__rights_of_the_server.sql) lists every right, and `PrivilegesIT` fails for
  a table without a decision.
- **Db2 for i.** The profile of the server, `NXRUN`, may read the views and call two procedures. The programs adopt the
  authority of `NXOWNER`. The [native README](../native/ibmi/README.md) has the profiles and the limits of this protection.

The reset of a sandbox is the one place that empties the append-only tables. The function `sandbox_truncate` refuses to work in
a database that does not carry the mark of a sandbox.

## Views as the shared surface

[read-views.json](../contracts/read-views.json) fixes the names, columns and types of the views that both databases define. One
query layer in Java reads these views in both modes and never reads a table. Commands never go through them.
[ADR 0005](adr/0005-shared-read-views.md) gives the reasons.

<!-- list: views -->

30 views: `v_user`, `v_business_day`, `v_customer`, `v_account`, `v_hold`, `v_journal`, `v_journal_line`, `v_gl_movement`, `v_gl_snapshot`, `v_approval`, `v_request`, `v_till`, `v_term_deposit`, `v_loan`, `v_loan_instalment`, `v_payment_order`, `v_virtual_account`, `v_biller`, `v_merchant`, `v_suspense`, `v_fx_rate`, `v_batch_run`, `v_batch_step`, `v_recon_run`, `v_recon_check`, `v_exception`, `v_risk_flag`, `v_audit`, `v_audit_seal`, `v_parameter`.

<!-- end -->

`V_ACCOUNT` calculates the available balance: ledger balance minus active holds minus the minimum balance of the product.
`V_JOURNAL` shows a reversed journal as `REVERSED` by looking for the journal that names it, because the original row never
changes.

## Changing the model

1. Add a migration. Never edit one that has been released: Flyway compares checksums and refuses to start.
2. Make the same change in `native/ibmi/qsqlsrc` and in `install-order.txt` for a new object.
3. Change `contracts/read-views.json` when a view changes. `node tools/schema/tables.mjs` stops when a view is missing on
   either side.
4. Grant the rights of the server in the migration. `PrivilegesIT` fails until a new table has them.
5. Run `node tools/schema/tables.mjs` and commit the result.
