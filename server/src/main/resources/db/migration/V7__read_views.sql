-- The read contract of contracts/read-views.json. Names and columns must match it exactly; a test compares them.

-- Views expose bank local time, as the Db2 for i views do.
create function bank_time(moment timestamptz) returns timestamp language sql stable parallel safe
    return moment at time zone 'Asia/Jakarta';

create view v_user as
select user_id, name as user_name, role_code, branch_code, status as user_status
from app_user;

create view v_business_day as
select business_date, state as day_state, previous_date
from business_day;

create view v_customer as
select c.cif_no, c.branch_code, c.name as customer_name, c.type as customer_type, c.risk_rating, c.status as customer_status,
       c.email, c.phone, c.opened_on,
       (select count(*) from account a where a.cif_no = c.cif_no)::integer as account_count
from customer c;

create view v_account as
select a.account_no, a.cif_no, c.name as customer_name, a.branch_code, a.product_code, p.kind as product_kind, a.control_gl,
       a.currency, a.status as account_status, a.restriction, a.ledger_balance,
       h.amount::numeric(19, 2) as hold_balance,
       (case when p.kind in ('SAVINGS', 'GIRO') then a.ledger_balance - h.amount - p.min_balance else 0 end)::numeric(19, 2)
           as available_balance,
       a.accrued_interest, a.accrued_posted, a.opened_on, a.closed_on, a.last_customer_txn_on, a.reactivated_on
from account a
         join customer c on c.cif_no = a.cif_no
         join product p on p.code = a.product_code
         cross join lateral (select coalesce(sum(amount), 0) as amount
                             from account_hold
                             where account_no = a.account_no and status = 'ACTIVE') h;

create view v_hold as
select hold_id, account_no, amount, reason, status as hold_status, placed_by, bank_time(placed_at) as placed_at,
       released_by, bank_time(released_at) as released_at
from account_hold;

create view v_journal as
select j.journal_no, j.reference, j.txn_code, j.business_date, j.value_date, j.origin_branch, j.channel, j.maker, j.checker,
       j.narrative, j.request_key, o.reference as reversal_of, r.reference as reversed_by,
       (case when r.journal_no is null then 'POSTED' else 'REVERSED' end)::varchar(8) as journal_status,
       bank_time(j.posted_at) as posted_at, j.amount, j.currency, j.line_count, j.approval_id, j.correlation_id
from journal j
         left join journal o on o.journal_no = j.reversal_of
         left join journal r on r.reversal_of = j.journal_no;

create view v_journal_line as
select l.journal_no, j.reference, l.line_no, j.txn_code, l.business_date, l.branch_code, l.gl_code, l.account_no, l.currency,
       l.dr_cr, l.amount, l.balance_after, bank_time(j.posted_at) as posted_at
from journal_line l
         join journal j on j.journal_no = l.journal_no;

create view v_gl_movement as
select business_date, branch_code, gl_code, currency,
       coalesce(sum(amount) filter (where dr_cr = 'D'), 0)::numeric(19, 2) as debit_total,
       coalesce(sum(amount) filter (where dr_cr = 'C'), 0)::numeric(19, 2) as credit_total
from journal_line
group by business_date, branch_code, gl_code, currency;

create view v_gl_snapshot as
select business_date, batch_kind, branch_code, gl_code, currency, closing_balance
from gl_snapshot;

create view v_approval as
select approval_id, operation, channel, origin_branch, maker, checker, status as approval_status, policy_reason, amount, currency,
       payload as payload_json, summary as request_summary, business_date, bank_time(requested_at) as requested_at,
       bank_time(decided_at) as decided_at, decision_reason, reference
from approval;

create view v_request as
select request_key, user_id, operation, channel, business_date, result as result_json, bank_time(created_at) as created_at
from idempotency_record;

create view v_till as
select till_id, user_id, branch_code, business_date, currency, opening_amount, cash_in, cash_out,
       (opening_amount + cash_in - cash_out)::numeric(19, 2) as expected_amount, counted_amount,
       (counted_amount - (opening_amount + cash_in - cash_out))::numeric(19, 2) as difference_amount,
       status as till_status, bank_time(opened_at) as opened_at, bank_time(closed_at) as closed_at,
       closed_by
from till;

create view v_term_deposit as
select t.account_no, a.cif_no, c.name as customer_name, a.branch_code, a.product_code, t.linked_account_no, t.principal,
       t.rate::numeric(15, 6) as rate, t.term_months, t.start_date, t.maturity_date, t.instruction, t.status as td_status,
       a.accrued_posted, t.rollover_count
from term_deposit t
         join account a on a.account_no = t.account_no
         join customer c on c.cif_no = a.cif_no;

create view v_loan as
select l.account_no, a.cif_no, c.name as customer_name, a.branch_code, a.product_code, l.settlement_account_no, l.principal,
       a.ledger_balance as outstanding, l.rate::numeric(15, 6) as rate, l.penalty_rate::numeric(15, 6) as penalty_rate,
       l.term_months, l.start_date, l.payment, l.status as loan_status, due.due_count, due.oldest_due_date
from loan l
         join account a on a.account_no = l.account_no
         join customer c on c.cif_no = a.cif_no
         cross join lateral (select count(*)::integer as due_count, min(due_date) as oldest_due_date
                             from loan_instalment
                             where account_no = l.account_no and status = 'DUE') due;

create view v_loan_instalment as
select i.account_no, i.instalment_no, i.due_date, i.principal, i.interest, i.penalty, i.status as instalment_status,
       i.recognised_on, i.paid_on, j.reference as paid_reference
from loan_instalment i
         left join journal j on j.journal_no = i.paid_journal_no;

create view v_payment_order as
select o.order_id, o.rail, o.account_no, o.to_bank, o.to_account_no, o.beneficiary_name, o.amount, o.fee,
       o.status as order_status, j.reference, s.reference as settlement_reference, o.business_date, o.maker,
       bank_time(o.created_at) as created_at, bank_time(o.resolved_at) as resolved_at, o.adapter_message
from payment_order o
         join journal j on j.journal_no = o.journal_no
         left join journal s on s.journal_no = o.settlement_journal_no;

create view v_virtual_account as
select v.va_no, v.name as va_name, v.account_no, c.name as customer_name, v.status as va_status
from virtual_account v
         join account a on a.account_no = v.account_no
         join customer c on c.cif_no = a.cif_no;

create view v_biller as
select biller_code, name as biller_name
from biller;

create view v_merchant as
select merchant_id, name as merchant_name, city
from merchant;

create view v_suspense as
select i.suspense_id, i.rail, i.to_account_no, i.amount, i.currency, i.reason, i.sender_bank, i.sender_name,
       i.status as suspense_status, j.reference, r.reference as resolution_reference, i.business_date,
       bank_time(i.created_at) as created_at, bank_time(i.resolved_at) as resolved_at
from suspense_item i
         join journal j on j.journal_no = i.journal_no
         left join journal r on r.journal_no = i.resolution_journal_no;

create view v_fx_rate as
select currency, rate_date, buy_rate, mid_rate, sell_rate
from fx_rate;

create view v_batch_run as
select run_id, kind as batch_kind, business_date, status as run_status, started_by, bank_time(started_at) as started_at,
       bank_time(completed_at) as completed_at, attempt_count, error_detail
from batch_run;

create view v_batch_step as
select run_id, step_no, step_name, status as step_status, item_count, journal_count, attempt_count,
       bank_time(started_at) as started_at, bank_time(completed_at) as completed_at, error_detail
from batch_step;

create view v_recon_run as
select recon_id, business_date, bank_time(run_at) as run_at, triggered_by, overall_result
from recon_run;

create view v_recon_check as
select recon_id, check_no, check_code, check_result, difference, detail
from recon_check;

create view v_exception as
select exception_id, type as exception_type, business_date, branch_code, amount, currency, source_ref, detail,
       status as exception_status, bank_time(opened_at) as opened_at, resolved_by, bank_time(resolved_at) as resolved_at,
       resolution_note
from exception_item;

create view v_risk_flag as
select f.flag_id, f.rule_code, j.reference, f.account_no, f.cif_no, f.amount, f.business_date, f.status as flag_status, f.detail,
       bank_time(f.created_at) as created_at, f.disposed_by, bank_time(f.disposed_at) as disposed_at, f.disposition_note
from risk_flag f
         join journal j on j.journal_no = f.journal_no;

create view v_audit as
select audit_no, bank_time(occurred_at) as occurred_at, business_date, user_id, role_code, branch_code, channel, operation,
       request_key, outcome, (case when replayed then 'Y' else 'N' end)::varchar(1) as replayed, error_code, reference, approval_id,
       correlation_id, payload_digest, execution_ms
from audit_log;

create view v_audit_seal as
select business_date, record_count, first_audit_no, last_audit_no, digest, previous_digest, bank_time(sealed_at) as sealed_at
from audit_seal;

create view v_parameter as
select parameter_key, parameter_value, parameter_type, min_value, max_value, description, updated_by, bank_time(updated_at) as updated_at
from parameter;
