package io.nexus400.query.cash;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.query.CurrencyAmount;
import io.nexus400.query.Filter;
import io.nexus400.query.KnownCodes;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.cash.BranchCash.Row;
import io.nexus400.query.system.CurrentBusinessDate;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class CashQueries {

    /** A user has one till per business date at a time but may open several in a row. */
    private static final PagedQuery<Till> BY_BRANCH_AND_USER = new PagedQuery<>(Till.class, Till.COLUMNS,
            "v_till t join v_user u on u.user_id = t.user_id", "t.branch_code, t.user_id, length(t.till_id), t.till_id");

    private record Position(String branch, String currency, BigDecimal vault, BigDecimal tellers, int openTills) {
    }

    private final ReadDatabase database;
    private final KnownCodes codes;
    private final Catalog catalog;

    CashQueries(ReadDatabase database, KnownCodes codes, Catalog catalog) {
        this.database = database;
        this.codes = codes;
        this.catalog = catalog;
    }

    public PageResult<Till> tills(TillFilter criteria, PageRequest page) {
        return database.read(jdbc -> BY_BRANCH_AND_USER.page(jdbc, new Filter()
                .equal("t.business_date", dateOrToday(jdbc, criteria.businessDate()))
                .equal("t.user_id", criteria.user()), page));
    }

    /**
     * @param businessDate null for the current business date
     * @param branch null for all branches
     */
    public BranchCash branchCash(LocalDate businessDate, String branch) {
        codes.requireBranch(branch);
        return database.read(jdbc -> {
            LocalDate date = dateOrToday(jdbc, businessDate);
            List<Row> rows = positions(jdbc, date, branch).stream()
                    .map(cash -> new Row(cash.branch(), catalog.branch(cash.branch()).name(), cash.currency(), cash.vault(),
                            cash.tellers(), cash.vault().add(cash.tellers()), cash.openTills()))
                    .toList();
            return new BranchCash(date, rows, totals(rows));
        });
    }

    private static LocalDate dateOrToday(JdbcClient jdbc, LocalDate date) {
        return date != null ? date : CurrentBusinessDate.read(jdbc);
    }

    /** GL 1010 is the vault of a branch and GL 1020 the cash in its tills. */
    private static List<Position> positions(JdbcClient jdbc, LocalDate date, String branch) {
        return jdbc.sql("""
                        select m.branch_code as branch, m.currency,
                               cast(sum(case when m.gl_code = '1010' then m.debit_total - m.credit_total else 0 end) as decimal(19, 2))
                                   as vault,
                               cast(sum(case when m.gl_code = '1020' then m.debit_total - m.credit_total else 0 end) as decimal(19, 2))
                                   as tellers,
                               (select count(*) from v_till t
                                where t.branch_code = m.branch_code and t.currency = m.currency and t.business_date = :date
                                  and t.till_status = 'OPEN') as open_tills
                        from v_gl_movement m
                        where m.gl_code in ('1010', '1020') and m.business_date <= :date
                          and (cast(:branch as varchar(3)) is null or m.branch_code = :branch)
                        group by m.branch_code, m.currency
                        order by m.branch_code, m.currency
                        """)
                .param("date", date)
                .param("branch", branch)
                .query(Position.class)
                .list();
    }

    private static List<CurrencyAmount> totals(List<Row> rows) {
        return rows.stream()
                .map(row -> new CurrencyAmount(row.currency(), row.total()))
                .collect(Collectors.toMap(CurrencyAmount::currency, Function.identity(), CurrencyAmount::plus, TreeMap::new))
                .values().stream().toList();
    }
}
