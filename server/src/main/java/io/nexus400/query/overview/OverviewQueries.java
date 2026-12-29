package io.nexus400.query.overview;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.query.CurrencyAmount;
import io.nexus400.query.KnownCodes;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.journal.JournalSummary;
import io.nexus400.query.overview.Overview.Deposits;
import io.nexus400.query.system.CurrentBusinessDate;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** In every statement a branch of null means the whole bank. */
@Repository
public class OverviewQueries {

    private static final int LAST_JOURNALS = 5;

    private final ReadDatabase database;
    private final KnownCodes codes;
    private final Comparator<String> currencyOrder;

    OverviewQueries(ReadDatabase database, KnownCodes codes, Catalog catalog) {
        this.database = database;
        this.codes = codes;
        this.currencyOrder = catalog.currencyOrder();
    }

    /** @param days number of most recent business dates with journals in the daily volume */
    public Overview overview(String branch, int days) {
        codes.requireBranch(branch);
        return database.read(jdbc -> {
            LocalDate today = CurrentBusinessDate.read(jdbc);
            return new Overview(today, branch, deposits(jdbc, branch, today), loans(jdbc, branch),
                    Volume.OfDay.of(volume(jdbc, branch, today, today), currencyOrder), pendingApprovals(jdbc, branch), openExceptions(jdbc, branch),
                    lastJournals(jdbc, branch), dailyVolume(jdbc, branch, days));
        });
    }

    /** Every movement of an account is a journal line, so the opening balance follows from the present one. */
    private List<Deposits> deposits(JdbcClient jdbc, String branch, LocalDate today) {
        return jdbc.sql("""
                        select a.currency,
                               sum(case when a.account_status = 'CLOSED' then 0 else 1 end) as account_count,
                               cast(sum(a.ledger_balance - coalesce(m.credits, 0) + coalesce(m.debits, 0)) as decimal(19, 2)) as opening,
                               cast(sum(coalesce(m.credits, 0)) as decimal(19, 2)) as credit_total,
                               cast(sum(coalesce(m.debits, 0)) as decimal(19, 2)) as debit_total,
                               cast(sum(a.ledger_balance) as decimal(19, 2)) as ledger_balance
                        from v_account a
                                 left join (select account_no,
                                                   sum(case when dr_cr = 'C' then amount else 0 end) as credits,
                                                   sum(case when dr_cr = 'D' then amount else 0 end) as debits
                                            from v_journal_line
                                            where business_date = :today and account_no is not null
                                            group by account_no) m on m.account_no = a.account_no
                        where a.product_kind <> 'LOAN' and (cast(:branch as varchar(3)) is null or a.branch_code = :branch)
                        group by a.currency
                        """)
                .param("today", today)
                .param("branch", branch)
                .query(Deposits.class)
                .stream().sorted(Comparator.comparing(Deposits::currency, currencyOrder)).toList();
    }

    private static BigDecimal loans(JdbcClient jdbc, String branch) {
        return jdbc.sql("""
                        select cast(coalesce(sum(ledger_balance), 0) as decimal(19, 2))
                        from v_account
                        where product_kind = 'LOAN' and (cast(:branch as varchar(3)) is null or branch_code = :branch)
                        """)
                .param("branch", branch)
                .query(BigDecimal.class)
                .single();
    }

    private static List<Volume.Group> volume(JdbcClient jdbc, String branch, LocalDate first, LocalDate last) {
        return jdbc.sql("""
                        select business_date, channel, txn_code, currency, sum(amount) as amount, count(*) as journal_count
                        from v_journal
                        where business_date between :first and :last
                          and (cast(:branch as varchar(3)) is null or origin_branch = :branch)
                        group by business_date, channel, txn_code, currency
                        """)
                .param("first", first)
                .param("last", last)
                .param("branch", branch)
                .query((row, number) -> new Volume.Group(row.getObject("business_date", LocalDate.class), row.getString("channel"),
                        row.getString("txn_code"), new CurrencyAmount(row.getString("currency"), row.getBigDecimal("amount")),
                        row.getLong("journal_count")))
                .list();
    }

    private List<Volume.OfDate> dailyVolume(JdbcClient jdbc, String branch, int days) {
        List<LocalDate> dates = jdbc.sql("""
                        select distinct business_date
                        from v_journal
                        where cast(:branch as varchar(3)) is null or origin_branch = :branch
                        order by business_date desc
                        offset 0 rows fetch next :days rows only
                        """)
                .param("branch", branch)
                .param("days", days)
                .query(LocalDate.class)
                .list();
        if (dates.isEmpty()) {
            return List.of();
        }
        return Volume.by(volume(jdbc, branch, dates.getLast(), dates.getFirst()), Volume.Group::businessDate, currencyOrder).entrySet().stream()
                .map(day -> new Volume.OfDate(day.getKey(), day.getValue()))
                .toList();
    }

    private static int pendingApprovals(JdbcClient jdbc, String branch) {
        return jdbc.sql("""
                        select count(*) from v_approval
                        where approval_status = 'PENDING' and (cast(:branch as varchar(3)) is null or origin_branch = :branch)
                        """)
                .param("branch", branch)
                .query(Integer.class)
                .single();
    }

    /** Findings about the whole bank have no branch and so count only without one. */
    private static int openExceptions(JdbcClient jdbc, String branch) {
        return jdbc.sql("""
                        select count(*) from v_exception
                        where exception_status = 'OPEN' and (cast(:branch as varchar(3)) is null or branch_code = :branch)
                        """)
                .param("branch", branch)
                .query(Integer.class)
                .single();
    }

    private static List<JournalSummary> lastJournals(JdbcClient jdbc, String branch) {
        return jdbc.sql("select " + JournalSummary.COLUMNS + """
                        from v_journal
                        where cast(:branch as varchar(3)) is null or origin_branch = :branch
                        order by journal_no desc
                        offset 0 rows fetch next :count rows only
                        """)
                .param("branch", branch)
                .param("count", LAST_JOURNALS)
                .query(JournalSummary.class)
                .list();
    }
}
