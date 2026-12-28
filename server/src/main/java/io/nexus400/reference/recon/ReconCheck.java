package io.nexus400.reference.recon;

import java.util.Arrays;
import java.util.stream.Collectors;

/**
 * The reconciliation checks in contract order. Each query returns one signed difference per position. All of them are joined into a
 * single statement, so the whole reconciliation sees one database snapshot even while postings continue.
 */
enum ReconCheck {

    TRIAL_BALANCE("""
            select sum(case dr_cr when 'D' then amount else -amount end) as difference
            from journal_line
            group by branch_code, currency
            """),

    INTERBRANCH("""
            select sum(case dr_cr when 'D' then amount else -amount end) as difference
            from journal_line
            where gl_code = '1900'
            group by currency
            """),

    SUBLEDGER("""
            select sum(value) as difference
            from (select a.branch_code, a.control_gl as gl_code, a.currency,
                         case p.kind when 'LOAN' then a.ledger_balance else -a.ledger_balance end as value
                  from account a join product p on p.code = a.product_code
                  union all
                  select branch_code, gl_code, currency, case dr_cr when 'D' then -amount else amount end
                  from journal_line
                  where gl_code in (select control_gl from product)) positions
            group by branch_code, gl_code, currency
            """),

    TILL("""
            select sum(value) as difference
            from (select branch_code, currency, opening_amount + cash_in - cash_out as value from till where status = 'OPEN'
                  union all
                  select branch_code, currency, case dr_cr when 'D' then -amount else amount end
                  from journal_line
                  where gl_code = '1020') positions
            group by branch_code, currency
            """),

    INTEREST_PAYABLE("""
            select sum(value) as difference
            from (select branch_code, currency, accrued_posted as value from account
                  union all
                  select branch_code, currency, case dr_cr when 'D' then amount else -amount end
                  from journal_line
                  where gl_code = '2100') positions
            group by branch_code, currency
            """),

    LOAN_INTEREST("""
            select sum(value) as difference
            from (select a.branch_code, a.currency, i.interest as value
                  from loan_instalment i join account a on a.account_no = i.account_no
                  where i.status = 'DUE'
                  union all
                  select branch_code, currency, case dr_cr when 'D' then -amount else amount end
                  from journal_line
                  where gl_code = '1210') positions
            group by branch_code, currency
            """),

    CLEARING("""
            select sum(value) as difference
            from (select amount as value from payment_order where status in ('SENT', 'IN_DOUBT')
                  union all
                  select case dr_cr when 'D' then amount else -amount end from journal_line where gl_code = '2310') positions
            """),

    SUSPENSE("""
            select sum(value) as difference
            from (select currency, amount as value from suspense_item where status = 'OPEN'
                  union all
                  select currency, case dr_cr when 'D' then amount else -amount end
                  from journal_line
                  where gl_code = '2300') positions
            group by currency
            """);

    private final String differences;

    ReconCheck(String differences) {
        this.differences = differences;
    }

    /** Every check with its number and the sum of absolute differences. */
    static String sql() {
        return Arrays.stream(values()).map(ReconCheck::summary).collect(Collectors.joining(" union all ", "", " order by check_no"));
    }

    private String summary() {
        return "select " + (ordinal() + 1) + " as check_no, '" + name() + "' as code, coalesce(sum(abs(difference)), 0)::numeric(19, 2)"
                + " as difference from (" + differences + ") per_position";
    }
}
