package io.nexus400.reference.savings;

import io.nexus400.reference.batch.BatchStep.Part;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Month-end records of savings and giro accounts. One per account and period marks the work as done. */
@Repository
class PeriodEndStore {

    /** @param journalNo null when there was nothing to post */
    record Capitalisation(String accountNo, BigDecimal gross, BigDecimal tax, Long journalNo) {
    }

    /** @param journalNo null when the account had no money to charge */
    record Fee(String accountNo, BigDecimal amount, Long journalNo) {
    }

    /** Interest that was accrued and not capitalised, a fraction below the smallest unit included. */
    private static final String WITH_INTEREST = """
            from account a join product p on p.code = a.product_code
            where p.kind in ('SAVINGS', 'GIRO') and a.status <> 'CLOSED' and (a.accrued_interest > 0 or a.accrued_posted > 0)
              and not exists (select 1 from interest_capitalisation c where c.account_no = a.account_no and c.period_end = :periodEnd)
            """;

    private static final String WITHOUT_FEE = """
            from account a
            where a.product_code in (:products) and a.status = 'ACTIVE'
              and not exists (select 1 from monthly_fee f where f.account_no = a.account_no and f.period_end = :periodEnd)
            """;

    private static final String BRANCHES = "select distinct a.branch_code as branch, null as currency ";
    private static final String ACCOUNTS = "select a.account_no ";

    private final JdbcClient jdbc;
    private final JdbcTemplate batch;

    PeriodEndStore(JdbcClient jdbc, JdbcTemplate batch) {
        this.jdbc = jdbc;
        this.batch = batch;
    }

    List<Part> branchesWithInterest(LocalDate periodEnd) {
        return jdbc.sql(BRANCHES + WITH_INTEREST + " order by branch").param("periodEnd", periodEnd).query(Part.class).list();
    }

    /** Ascending. */
    List<String> accountsWithInterest(String branch, LocalDate periodEnd) {
        return jdbc.sql(ACCOUNTS + WITH_INTEREST + " and a.branch_code = :branch order by a.account_no")
                .param("periodEnd", periodEnd)
                .param("branch", branch)
                .query(String.class)
                .list();
    }

    void insertCapitalisations(List<Capitalisation> capitalisations, LocalDate periodEnd) {
        batch.batchUpdate("insert into interest_capitalisation (account_no, period_end, gross, tax, journal_no) values (?, ?, ?, ?, ?)",
                capitalisations.stream().map(entry -> new Object[] {entry.accountNo(), periodEnd, entry.gross(), entry.tax(),
                        entry.journalNo()}).toList());
    }

    /** @param products codes of the products with a monthly fee */
    List<Part> branchesWithoutFee(Collection<String> products, LocalDate periodEnd) {
        return jdbc.sql(BRANCHES + WITHOUT_FEE + " order by branch").param("products", products).param("periodEnd", periodEnd)
                .query(Part.class).list();
    }

    /** Ascending. */
    List<String> accountsWithoutFee(Collection<String> products, String branch, LocalDate periodEnd) {
        return jdbc.sql(ACCOUNTS + WITHOUT_FEE + " and a.branch_code = :branch order by a.account_no")
                .param("products", products)
                .param("periodEnd", periodEnd)
                .param("branch", branch)
                .query(String.class)
                .list();
    }

    void insertFees(List<Fee> fees, LocalDate periodEnd) {
        batch.batchUpdate("insert into monthly_fee (account_no, period_end, amount, journal_no) values (?, ?, ?, ?)",
                fees.stream().map(fee -> new Object[] {fee.accountNo(), periodEnd, fee.amount(), fee.journalNo()}).toList());
    }
}
