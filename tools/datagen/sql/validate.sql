-- Second check of a loaded data set, on the read views of contracts/read-views.json.
-- Plain SQL for PostgreSQL and Db2 for i. Every statement counts problems, so every result must be 0.

-- name: TRIAL_BALANCE
select count(*) as problems
from (select branch_code, currency
      from v_gl_movement
      group by branch_code, currency
      having sum(debit_total) <> sum(credit_total)) differences;

-- name: INTERBRANCH
select count(*) as problems
from (select currency
      from v_gl_movement
      where gl_code = '1900'
      group by currency
      having sum(debit_total) <> sum(credit_total)) differences;

-- name: SUBLEDGER
select count(*) as problems
from (select branch_code, gl_code, currency
      from (select branch_code, control_gl as gl_code, currency,
                   case product_kind when 'LOAN' then ledger_balance else -ledger_balance end as amount
            from v_account
            union all
            select branch_code, gl_code, currency, credit_total - debit_total
            from v_gl_movement
            where gl_code in (select control_gl from v_account)) positions
      group by branch_code, gl_code, currency
      having sum(amount) <> 0) differences;

-- name: TILL
select count(*) as problems
from (select branch_code, currency
      from (select branch_code, currency, expected_amount as amount
            from v_till
            where till_status = 'OPEN'
            union all
            select branch_code, currency, credit_total - debit_total
            from v_gl_movement
            where gl_code = '1020') positions
      group by branch_code, currency
      having sum(amount) <> 0) differences;

-- name: INTEREST_PAYABLE
select count(*) as problems
from (select branch_code, currency
      from (select branch_code, currency, accrued_posted as amount
            from v_account
            union all
            select branch_code, currency, debit_total - credit_total
            from v_gl_movement
            where gl_code = '2100') positions
      group by branch_code, currency
      having sum(amount) <> 0) differences;

-- name: LOAN_INTEREST
select count(*) as problems
from (select branch_code
      from (select l.branch_code, i.interest as amount
            from v_loan_instalment i
                     join v_loan l on l.account_no = i.account_no
            where i.instalment_status = 'DUE'
            union all
            select branch_code, credit_total - debit_total
            from v_gl_movement
            where gl_code = '1210') positions
      group by branch_code
      having sum(amount) <> 0) differences;

-- name: CLEARING
select count(*) as problems
from (select sum(amount) as difference
      from (select amount
            from v_payment_order
            where order_status in ('SENT', 'IN_DOUBT')
            union all
            select debit_total - credit_total
            from v_gl_movement
            where gl_code = '2310') positions) total
where difference <> 0;

-- name: SUSPENSE
select count(*) as problems
from (select currency
      from (select currency, amount
            from v_suspense
            where suspense_status = 'OPEN'
            union all
            select currency, debit_total - credit_total
            from v_gl_movement
            where gl_code = '2300') positions
      group by currency
      having sum(amount) <> 0) differences;

-- name: JOURNAL_BALANCE
select count(*) as problems
from (select journal_no, branch_code, currency
      from v_journal_line
      group by journal_no, branch_code, currency
      having sum(case dr_cr when 'D' then amount else -amount end) <> 0) differences;

-- name: JOURNAL_LINES
select count(*) as problems
from v_journal j
         left join (select journal_no, count(*) as line_count, max(line_no) as last_line,
                           min(business_date) as first_date, max(business_date) as last_date
                    from v_journal_line
                    group by journal_no) l on l.journal_no = j.journal_no
where l.journal_no is null
   or l.line_count <> j.line_count
   or l.last_line <> j.line_count
   or l.first_date <> j.business_date
   or l.last_date <> j.business_date;

-- name: BALANCE_CHAIN
select count(*) as problems
from (select l.account_no, l.balance_after,
             case when a.product_kind = 'LOAN' and l.dr_cr = 'D' or a.product_kind <> 'LOAN' and l.dr_cr = 'C'
                      then l.amount else -l.amount end as movement,
             lag(l.balance_after) over (partition by l.account_no order by l.journal_no, l.line_no) as previous_balance
      from v_journal_line l
               join v_account a on a.account_no = l.account_no) chain
where balance_after <> coalesce(previous_balance, 0) + movement
   or balance_after < 0;

-- name: CLOSING_BALANCE
select count(*) as problems
from v_account a
         left join (select l.account_no,
                           sum(case l.dr_cr when 'D' then l.amount else -l.amount end) as net_debit
                    from v_journal_line l
                    where l.account_no is not null
                    group by l.account_no) m on m.account_no = a.account_no
where a.ledger_balance <> case a.product_kind when 'LOAN' then coalesce(m.net_debit, 0) else -coalesce(m.net_debit, 0) end;

-- name: GL_SNAPSHOT
select count(*) as problems
from (select branch_code, gl_code, currency
      from (select s.branch_code, s.gl_code, s.currency, s.closing_balance as amount
            from v_gl_snapshot s
            where s.business_date = (select max(business_date) from v_gl_snapshot)
              and s.batch_kind = (select max(k.batch_kind)
                                  from v_gl_snapshot k
                                  where k.business_date = (select max(business_date) from v_gl_snapshot))
            union all
            select branch_code, gl_code, currency, credit_total - debit_total
            from v_gl_movement
            where business_date <= (select max(business_date) from v_gl_snapshot)) positions
      group by branch_code, gl_code, currency
      having sum(amount) <> 0) differences;

-- name: TERM_DEPOSITS
select count(*) as problems
from v_term_deposit t
         join v_account a on a.account_no = t.account_no
where t.td_status = 'ACTIVE' and t.principal <> a.ledger_balance
   or t.td_status <> 'ACTIVE' and a.account_status <> 'CLOSED';

-- name: LOANS
select count(*) as problems
from v_loan l
         join v_account a on a.account_no = l.account_no
         left join (select account_no, sum(principal) as planned,
                           sum(case when instalment_status in ('SCHEDULED', 'DUE') then principal else 0 end) as unpaid
                    from v_loan_instalment
                    group by account_no) i on i.account_no = l.account_no
where i.account_no is null
   or i.planned <> l.principal
   or i.unpaid <> a.ledger_balance;

-- name: REVERSALS
select count(*) as problems
from v_journal r
         join v_journal o on o.reference = r.reversal_of
where r.amount <> o.amount
   or r.currency <> o.currency
   or r.line_count <> o.line_count
   or o.journal_status <> 'REVERSED';

-- name: APPROVALS
select count(*) as problems
from v_journal j
         join v_approval a on a.approval_id = j.approval_id
where a.approval_status <> 'APPROVED'
   or a.maker <> j.maker
   or a.checker <> j.checker;

-- name: BATCHES
select count(*) as problems
from (select run_id as reference from v_batch_run where run_status <> 'COMPLETED'
      union all
      select run_id from v_batch_step where step_status <> 'COMPLETED'
      union all
      select recon_id from v_recon_run where overall_result <> 'PASS'
      union all
      select reference from v_journal where business_date > (select max(business_date) from v_business_day)) findings;
