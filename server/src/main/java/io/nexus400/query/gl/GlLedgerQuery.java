package io.nexus400.query.gl;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount;
import io.nexus400.query.DateRange;
import io.nexus400.query.KnownCodes;
import io.nexus400.query.PageRequest;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.gl.GlLedger.Line;
import io.nexus400.query.gl.GlLedger.Totals;
import io.nexus400.query.system.CurrentBusinessDate;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class GlLedgerQuery {

    private final ReadDatabase database;
    private final KnownCodes codes;
    private final Catalog catalog;

    GlLedgerQuery(ReadDatabase database, KnownCodes codes, Catalog catalog) {
        this.database = database;
        this.codes = codes;
        this.catalog = catalog;
    }

    /**
     * Empty when the chart has no such account.
     *
     * @param branch null for the whole bank
     * @param from null for the last date only
     * @param to null for the current business date
     */
    public Optional<GlLedger> find(String gl, String branch, String currency, LocalDate from, LocalDate to, PageRequest page) {
        codes.requireBranch(branch);
        codes.requireCurrency(currency);
        return catalog.findGlAccount(gl).map(account -> database.read(jdbc -> {
            LocalDate last = to == null ? CurrentBusinessDate.read(jdbc) : to;
            return ledger(jdbc, account, branch, currency, new DateRange(from == null ? last : from, last), page);
        }));
    }

    private static GlLedger ledger(JdbcClient jdbc, GlAccount account, String branch, String currency, DateRange range, PageRequest page) {
        String position = "gl_code = :gl and currency = :currency" + (branch == null ? "" : " and branch_code = :branch");
        Map<String, Object> values = new HashMap<>(Map.of("gl", account.code(), "currency", currency, "from", range.from(), "to", range.to()));
        if (branch != null) {
            values.put("branch", branch);
        }
        BigDecimal opening = opening(jdbc, position, values);
        Totals totals = totals(jdbc, position, values);
        return new GlLedger(account.code(), account.name(), account.glClass(), branch, currency, range.from(), range.to(), opening,
                opening.add(totals.debitAmount()).subtract(totals.creditAmount()), totals, lines(jdbc, position, values, opening, page),
                page.number(), page.size(), totals.debitCount() + totals.creditCount());
    }

    private static BigDecimal opening(JdbcClient jdbc, String position, Map<String, Object> values) {
        return jdbc.sql("select cast(coalesce(sum(debit_total - credit_total), 0) as decimal(19, 2)) from v_gl_movement where " + position
                        + " and business_date < :from")
                .params(values)
                .query(BigDecimal.class)
                .single();
    }

    private static Totals totals(JdbcClient jdbc, String position, Map<String, Object> values) {
        return jdbc.sql("""
                        select cast(coalesce(sum(case dr_cr when 'D' then amount else 0 end), 0) as decimal(19, 2)) as debit_amount,
                               cast(coalesce(sum(case dr_cr when 'C' then amount else 0 end), 0) as decimal(19, 2)) as credit_amount,
                               count(case dr_cr when 'D' then 1 end) as debit_count,
                               count(case dr_cr when 'C' then 1 end) as credit_count
                        from v_journal_line
                        where business_date between :from and :to and
                        """ + position)
                .params(values)
                .query(Totals.class)
                .single();
    }

    /** The balance runs over the whole range before the page is cut out of it. Narratives are added to the page only. */
    private static List<Line> lines(JdbcClient jdbc, String position, Map<String, Object> values, BigDecimal opening, PageRequest page) {
        return jdbc.sql("""
                        select l.reference, l.line_no, l.txn_code, l.business_date, l.posted_at, l.branch_code as branch, l.account_no,
                               j.narrative, l.dr_cr, l.amount, l.balance
                        from (select journal_no, reference, line_no, txn_code, business_date, posted_at, branch_code, account_no, dr_cr,
                                     amount,
                                     cast(:opening as decimal(19, 2)) + sum(case dr_cr when 'D' then amount else -amount end)
                                         over (order by journal_no, line_no rows unbounded preceding) as balance
                              from v_journal_line
                              where business_date between :from and :to and
                        """ + position + """

                              order by journal_no, line_no
                              offset :pageOffset rows fetch next :pageSize rows only) l
                                 join v_journal j on j.journal_no = l.journal_no
                        order by l.journal_no, l.line_no
                        """)
                .params(values)
                .param("opening", opening)
                .param("pageOffset", (long) page.number() * page.size())
                .param("pageSize", page.size())
                .query(Line.class)
                .list();
    }
}
