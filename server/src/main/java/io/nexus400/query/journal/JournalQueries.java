package io.nexus400.query.journal;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.query.Filter;
import io.nexus400.query.KnownCodes;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.journal.JournalDetail.Line;
import io.nexus400.query.journal.JournalTimeline.Order;
import io.nexus400.query.risk.RiskFlag;
import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class JournalQueries {

    private static final PagedQuery<JournalSummary> NEWEST_FIRST =
            new PagedQuery<>(JournalSummary.class, JournalSummary.COLUMNS, "v_journal j", "journal_no desc");

    private record Trace(String requestKey, String approvalId, String correlationId) {
    }

    private record StoredLine(int lineNo, String branch, String gl, String accountNo, String currency, String drCr, BigDecimal amount,
            BigDecimal balanceAfter) {
    }

    private final ReadDatabase database;
    private final Catalog catalog;
    private final KnownCodes codes;

    JournalQueries(ReadDatabase database, Catalog catalog, KnownCodes codes) {
        this.database = database;
        this.catalog = catalog;
        this.codes = codes;
    }

    public PageResult<JournalSummary> search(JournalFilter criteria, PageRequest page) {
        codes.requireTxnCode(criteria.txnCode());
        codes.requireChannel(criteria.channel());
        Filter filter = new Filter()
                .equal("business_date", criteria.businessDate())
                .equal("origin_branch", criteria.branch())
                .equal("txn_code", criteria.txnCode())
                .equal("channel", criteria.channel())
                .equal("journal_status", criteria.status() == null ? null : criteria.status().name())
                .equal("reference", criteria.reference())
                .equal("maker", criteria.maker())
                .matching("exists (select 1 from v_journal_line l where l.journal_no = j.journal_no and l.account_no = :account)",
                        "account", criteria.accountNo());
        return database.read(jdbc -> NEWEST_FIRST.page(jdbc, filter, page));
    }

    /** @param showRiskFlags false for a reader who may know that a flag was raised, but not why */
    public Optional<JournalDetail> find(String reference, boolean showRiskFlags) {
        return database.read(jdbc -> jdbc.sql("select " + JournalSummary.COLUMNS + " from v_journal where reference = ?")
                .param(reference)
                .query(JournalSummary.class)
                .optional()
                .map(journal -> detail(jdbc, journal, showRiskFlags)));
    }

    private JournalDetail detail(JdbcClient jdbc, JournalSummary journal, boolean showRiskFlags) {
        String reference = journal.reference();
        Trace trace = jdbc.sql("select request_key, approval_id, correlation_id from v_journal where reference = ?")
                .param(reference).query(Trace.class).single();
        Order order = order(jdbc, reference).orElse(null);
        List<RiskFlag> riskFlags = jdbc.sql("select " + RiskFlag.COLUMNS + " from v_risk_flag where reference = ? order by rule_code")
                .param(reference).query(RiskFlag.class).list();
        boolean reversible = catalog.txnCode(journal.txnCode()).reversible() && journal.reversedBy() == null;
        return new JournalDetail(journal, trace.requestKey(), trace.approvalId(), trace.correlationId(),
                order == null ? null : order.orderId(), reversible, lines(jdbc, reference),
                new JournalTimeline(jdbc).of(journal, trace.approvalId(), order, riskFlags, showRiskFlags),
                showRiskFlags ? riskFlags : null);
    }

    private List<Line> lines(JdbcClient jdbc, String reference) {
        return jdbc.sql("""
                        select line_no, branch_code as branch, gl_code as gl, account_no, currency, dr_cr, amount, balance_after
                        from v_journal_line where reference = ? order by line_no
                        """)
                .param(reference)
                .query(StoredLine.class)
                .stream()
                .map(line -> new Line(line.lineNo(), line.branch(), line.gl(), catalog.glAccount(line.gl()).name(), line.accountNo(),
                        line.currency(), line.drCr(), line.amount(), line.balanceAfter()))
                .toList();
    }

    /** The order belongs to the outgoing journal and to the journal that settled or returned it. */
    private static Optional<Order> order(JdbcClient jdbc, String reference) {
        return jdbc.sql("""
                        select order_id, rail, order_status as status, settlement_reference, created_at, resolved_at, adapter_message
                        from v_payment_order where reference = :reference or settlement_reference = :reference
                        """)
                .param("reference", reference)
                .query(Order.class)
                .optional();
    }
}
