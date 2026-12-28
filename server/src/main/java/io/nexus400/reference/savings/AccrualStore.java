package io.nexus400.reference.savings;

import io.nexus400.reference.batch.BatchStep.Part;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The daily interest records of savings and giro accounts. One per account and date marks the accrual as done. */
@Repository
class AccrualStore {

    /**
     * @param accrued interest of these days
     * @param posted the running total the ledger holds after this accrual
     * @param postedDelta what this accrual added to the ledger
     */
    record DailyInterest(String accountNo, BigDecimal balance, BigDecimal rate, BigDecimal accrued, BigDecimal runningTotal,
            BigDecimal posted, BigDecimal postedDelta) {
    }

    private static final String EARNING_ACCOUNTS = """
            from account a join product p on p.code = a.product_code
            where p.kind in ('SAVINGS', 'GIRO') and a.status <> 'CLOSED' and a.ledger_balance > 0
            """;

    private final JdbcClient jdbc;
    private final JdbcTemplate batch;

    AccrualStore(JdbcClient jdbc, JdbcTemplate batch) {
        this.jdbc = jdbc;
        this.batch = batch;
    }

    List<Part> groups() {
        return jdbc.sql("select distinct a.branch_code as branch, a.currency " + EARNING_ACCOUNTS + " order by branch, currency")
                .query(Part.class)
                .list();
    }

    /** Accounts of the group that have no interest for the date yet, ascending. */
    List<String> outstanding(Part group, LocalDate date) {
        return jdbc.sql("select a.account_no " + EARNING_ACCOUNTS + """
                          and a.branch_code = ? and a.currency = ?
                          and not exists (select 1 from interest_accrual i where i.account_no = a.account_no and i.accrual_date = ?)
                        order by a.account_no
                        """)
                .params(group.branch(), group.currency(), date)
                .query(String.class)
                .list();
    }

    /** @param journalNo the journal of the whole group, or null when nothing was posted */
    void insert(List<DailyInterest> interest, LocalDate date, long days, Long journalNo) {
        batch.batchUpdate("""
                        insert into interest_accrual (account_no, accrual_date, days, balance, rate, accrued, posted_delta, journal_no)
                        values (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                interest.stream().map(entry -> new Object[] {entry.accountNo(), date, days, entry.balance(), entry.rate(), entry.accrued(),
                        entry.postedDelta(), journalNo}).toList());
    }
}
