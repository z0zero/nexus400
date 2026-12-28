package io.nexus400.reference.deposit;

import io.nexus400.reference.batch.BatchStep.Part;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.rules.DepositCycle;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Daily interest of term deposits. The row per account and date is the marker that keeps a repeated step from accruing twice. */
@Repository
class DepositAccrualStore {

    /** @param posted the part of the interest that GL 2100 holds already */
    record Accruing(String accountNo, BigDecimal principal, BigDecimal rate, LocalDate startDate, LocalDate maturityDate,
            BigDecimal posted) {

        DepositCycle cycle() {
            return new DepositCycle(principal, rate, startDate, maturityDate);
        }
    }

    /** @param accrued interest since the start of the cycle */
    record Accrued(Accruing deposit, int days, BigDecimal accrued, BigDecimal posted) {

        BigDecimal delta() {
            return posted.subtract(deposit.posted());
        }
    }

    private static final String RUNNING_DEPOSITS = """
            from term_deposit d join account a on a.account_no = d.account_no
            where d.status = 'ACTIVE' and a.branch_code = :branch and a.currency = :currency
            """;

    private final JdbcClient jdbc;
    private final JdbcTemplate batch;

    DepositAccrualStore(JdbcClient jdbc, JdbcTemplate batch) {
        this.jdbc = jdbc;
        this.batch = batch;
    }

    List<Part> groups() {
        return jdbc.sql("""
                        select distinct a.branch_code as branch, a.currency
                        from term_deposit d join account a on a.account_no = d.account_no
                        where d.status = 'ACTIVE'
                        order by branch, currency
                        """)
                .query(Part.class)
                .list();
    }

    /** Locks the deposits of a group and returns those that have started but not accrued on the business date yet. */
    List<Accruing> lockPending(Part group, LocalDate businessDate) {
        jdbc.sql("select a.account_no " + RUNNING_DEPOSITS + "order by a.account_no for no key update of a")
                .param("branch", group.branch()).param("currency", group.currency())
                .query(String.class).list();
        return jdbc.sql("select d.account_no, d.principal, d.rate, d.start_date, d.maturity_date, a.accrued_posted as posted "
                        + RUNNING_DEPOSITS + """
                        and d.start_date <= :businessDate and not exists (
                            select 1 from interest_accrual i where i.account_no = d.account_no and i.accrual_date = :businessDate)
                        order by d.account_no
                        """)
                .param("branch", group.branch()).param("currency", group.currency()).param("businessDate", businessDate)
                .query(Accruing.class).list();
    }

    /** @param journal the journal with the total of the group, or null when no interest had to be posted */
    void record(List<Accrued> accruals, LocalDate businessDate, Posting journal) {
        Long journalNo = journal == null ? null : journal.journalNo();
        batch.batchUpdate("""
                insert into interest_accrual (account_no, accrual_date, days, balance, rate, accrued, posted_delta, journal_no)
                values (?, ?, ?, ?, ?, ?, ?, ?)
                """, accruals.stream().map(accrual -> new Object[] {accrual.deposit().accountNo(), businessDate, accrual.days(),
                        accrual.deposit().principal(), accrual.deposit().rate(), accrual.accrued(), accrual.delta(), journalNo}).toList());
    }
}
