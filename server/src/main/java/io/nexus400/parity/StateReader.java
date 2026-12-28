package io.nexus400.parity;

import static java.util.stream.Collectors.groupingBy;
import static java.util.stream.Collectors.mapping;
import static java.util.stream.Collectors.toCollection;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.EngineInfo;
import io.nexus400.parity.NormalisedState.Account;
import io.nexus400.parity.NormalisedState.Day;
import io.nexus400.parity.NormalisedState.Engine;
import io.nexus400.parity.NormalisedState.Line;
import io.nexus400.parity.NormalisedState.OpenItems;
import io.nexus400.query.ReadDatabase;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Reads the normalised state of whichever engine is active through the shared read views. */
@Component
public class StateReader {

    private record Header(long journalNo, String reference, String txnCode, LocalDate businessDate, String originBranch,
            String reversalOf) {
    }

    private record StoredLine(long journalNo, String branch, String gl, String accountNo, String currency, String drCr,
            BigDecimal amount) {
    }

    private final ReadDatabase database;
    private final BankingEngine engine;
    private final SeedDifferences differences = new SeedDifferences();

    StateReader(ReadDatabase database, BankingEngine engine) {
        this.database = database;
        this.engine = engine;
    }

    /** The state without steps, for a bank that was not driven by a scenario. */
    public NormalisedState read(String scenario, long lastSeededJournalNo) {
        List<PostedJournal> journals = journalsAfter(lastSeededJournalNo);
        return read(scenario, List.of(), journals, JournalLabels.assign(journals, List.of()));
    }

    NormalisedState read(String scenario, List<NormalisedState.Step> steps, List<PostedJournal> journals, JournalLabels labels) {
        return database.read(jdbc -> new NormalisedState(scenario, provenance(), steps,
                journals.stream()
                        .sorted(Comparator.comparingInt(journal -> labels.position(journal.reference())))
                        .map(journal -> journal.labelled(labels))
                        .toList(),
                accounts(jdbc), generalLedger(jdbc), differences.termDeposits(jdbc), differences.loans(jdbc), openItems(jdbc), day(jdbc)));
    }

    private Engine provenance() {
        EngineInfo info = engine.info();
        return new Engine(info.mode().name(), info.name(), info.version());
    }

    long lastJournalNo() {
        return database.read(jdbc -> jdbc.sql("select max(journal_no) from v_journal").query(Long.class).single());
    }

    List<PostedJournal> journalsAfter(long journalNo) {
        return database.read(jdbc -> {
            Map<Long, List<Line>> lines = jdbc.sql("""
                            select journal_no, branch_code as branch, gl_code as gl, account_no, currency, dr_cr, amount
                            from v_journal_line where journal_no > ?
                            """)
                    .param(journalNo)
                    .query(StoredLine.class)
                    .stream()
                    .sorted(Comparator.comparing(StoredLine::branch).thenComparing(StoredLine::gl)
                            .thenComparing(line -> line.accountNo() == null ? "" : line.accountNo())
                            .thenComparing(StoredLine::currency).thenComparing(StoredLine::drCr).thenComparing(StoredLine::amount))
                    .collect(groupingBy(StoredLine::journalNo, mapping(StateReader::line,
                            toCollection(ArrayList::new))));
            return jdbc.sql("""
                            select journal_no, reference, txn_code, business_date, origin_branch, reversal_of
                            from v_journal where journal_no > ? order by journal_no
                            """)
                    .param(journalNo)
                    .query(Header.class)
                    .stream()
                    .map(header -> new PostedJournal(header.journalNo(), header.reference(), header.txnCode(),
                            header.businessDate().toString(), header.originBranch(), header.reversalOf(), lines.get(header.journalNo())))
                    .toList();
        });
    }

    private static Line line(StoredLine line) {
        return new Line(line.branch(), line.gl(), line.accountNo(), line.currency(), line.drCr(), line.amount().toPlainString());
    }

    private static List<Account> accounts(JdbcClient jdbc) {
        return jdbc.sql("""
                        select account_no, currency, ledger_balance, available_balance, account_status, restriction, accrued_interest,
                               accrued_posted
                        from v_account order by account_no
                        """)
                .query((row, number) -> new Account(row.getString("account_no"), row.getString("currency"),
                        decimal(row.getBigDecimal("ledger_balance")), decimal(row.getBigDecimal("available_balance")),
                        row.getString("account_status"), row.getString("restriction"), decimal(row.getBigDecimal("accrued_interest")),
                        decimal(row.getBigDecimal("accrued_posted"))))
                .list();
    }

    /** Debit minus credit per branch, GL and currency. Positions of zero are left out. */
    private static Map<String, String> generalLedger(JdbcClient jdbc) {
        Map<String, String> positions = new TreeMap<>();
        jdbc.sql("""
                        select branch_code, gl_code, currency, sum(debit_total) - sum(credit_total) as net
                        from v_gl_movement
                        group by branch_code, gl_code, currency
                        having sum(debit_total) <> sum(credit_total)
                        """)
                .query(row -> {
                    positions.put(row.getString("branch_code") + "/" + row.getString("gl_code") + "/" + row.getString("currency"),
                            decimal(row.getBigDecimal("net")));
                });
        return positions;
    }

    private static OpenItems openItems(JdbcClient jdbc) {
        return new OpenItems(
                items(jdbc, "select operation from v_approval where approval_status = 'PENDING'"),
                items(jdbc, "select exception_type from v_exception where exception_status = 'OPEN'"),
                items(jdbc, "select amount, reason from v_suspense where suspense_status = 'OPEN'"),
                items(jdbc, "select rail, amount, order_status from v_payment_order"),
                items(jdbc, "select rule_code from v_risk_flag where flag_status = 'OPEN'"),
                items(jdbc, "select account_no, amount from v_hold where hold_status = 'ACTIVE'"),
                items(jdbc, "select user_id, expected_amount from v_till where till_status = 'OPEN'"));
    }

    /** One entry per row: its columns joined by colons. */
    private static List<String> items(JdbcClient jdbc, String sql) {
        return jdbc.sql(sql)
                .query((row, number) -> {
                    List<String> parts = new ArrayList<>();
                    for (int column = 1; column <= row.getMetaData().getColumnCount(); column++) {
                        parts.add(row.getString(column));
                    }
                    return String.join(":", parts);
                })
                .stream()
                .sorted()
                .toList();
    }

    private static Day day(JdbcClient jdbc) {
        return jdbc.sql("select business_date, day_state from v_business_day")
                .query((row, number) -> new Day(row.getObject("business_date", LocalDate.class).toString(), row.getString("day_state")))
                .single();
    }

    static String decimal(BigDecimal value) {
        return value.toPlainString();
    }
}
