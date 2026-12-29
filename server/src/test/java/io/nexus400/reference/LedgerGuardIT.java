package io.nexus400.reference;

import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import io.nexus400.support.SandboxTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

/** The database refuses what the engine would never do, even for someone with direct SQL access. */
@SandboxTest
class LedgerGuardIT {

    private static final long POSTED = 40019;
    private static final long NEW = 99999;

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Database database;
    @Autowired
    private TransactionTemplate transactions;

    @BeforeEach
    void postOne() {
        bank.reset();
        assertPosted(bank.transfer("001400000001", "001400000002", "500000.00"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "update journal_line set amount = 1 where journal_no = 40019",
        "delete from journal_line where journal_no = 40019",
        "update journal set narrative = 'changed' where journal_no = 40019",
        "delete from journal where journal_no = 40019",
        "truncate journal_line",
        "update audit_log set outcome = 'REJECTED'",
        "delete from audit_log",
        "truncate audit_log"
    })
    void notEvenTheOwnerChangesPostedRecords(String statement) {
        assertThatThrownBy(() -> JdbcClient.create(database.owner()).sql(statement).update()).hasStackTraceContaining("append-only");
    }

    @Test
    void anUnbalancedJournalCannotCommit() {
        assertRefused("is not balanced", () -> {
            header(2);
            line(NEW, 1, "D", "1000.00");
            line(NEW, 2, "C", "999.00");
        });
        assertRefused("does not have 3 lines", () -> {
            header(3);
            line(NEW, 1, "D", "1000.00");
            line(NEW, 2, "C", "1000.00");
        });
        assertThat(jdbc.sql("select count(*) from journal where journal_no = ?").param(NEW).query(Long.class).single()).isZero();
        transactions.executeWithoutResult(status -> balancedJournal());
    }

    /** A caller can have the journal verified before the commit. */
    @Test
    void aVerifiedJournalAcceptsNoFurtherLineInItsOwnTransaction() {
        assertRefused("has only 2 lines", () -> {
            balancedJournal();
            jdbc.sql("set constraints all immediate").update();
            line(NEW, 3, "C", "99999.00");
        });
    }

    @Test
    void aPostedJournalAcceptsNoFurtherLines() {
        assertRefused("not open for lines", () -> {
            line(POSTED, 3, "D", "1.00");
            line(POSTED, 4, "C", "1.00");
        });
    }

    /** PostgreSQL lets everybody create temporary tables, and such a table hides the real one of the same name. */
    @Test
    void aTemporaryTableDoesNotDeceiveTheGuards() {
        JdbcClient administrator = JdbcClient.create(database.administrator());
        administrator.sql("grant temporary on database " + Database.NAME + " to public").update();
        try {
            assertRefused("not open for lines", () -> {
                jdbc.sql("""
                        create temporary table journal on commit drop as
                        select journal_no, business_date, 9 as line_count, pg_current_xact_id() as posting_xid from nexus.journal
                        """).update();
                line(POSTED, 3, "D", "1.00");
            });
            assertRefused("does not have 2 lines", () -> {
                header(2);
                line(NEW, 1, "D", "1000.00");
                jdbc.sql("""
                        create temporary table journal_line on commit drop as
                        select 99999 as journal_no, '001' as branch_code, 'IDR' as currency, side as dr_cr, 1 as amount
                        from unnest(array['D', 'C']) as side
                        """).update();
            });
        } finally {
            administrator.sql("revoke temporary on database " + Database.NAME + " from public").update();
        }
    }

    private void assertRefused(String reason, Runnable work) {
        assertThatThrownBy(() -> transactions.executeWithoutResult(status -> work.run())).hasStackTraceContaining(reason);
    }

    private void balancedJournal() {
        header(2);
        line(NEW, 1, "D", "1000.00");
        line(NEW, 2, "C", "1000.00");
    }

    private void header(int lineCount) {
        jdbc.sql("""
                        insert into journal (journal_no, txn_code, business_date, value_date, origin_branch, channel, maker, amount,
                                             currency, line_count)
                        values (?, 'GLJ', '2026-01-30', '2026-01-30', '001', 'TELLER', 'FINANCE01', 1000, 'IDR', ?)
                        """)
                .params(NEW, lineCount).update();
    }

    private void line(long journalNo, int lineNo, String side, String amount) {
        jdbc.sql("""
                        insert into nexus.journal_line (journal_no, line_no, business_date, branch_code, gl_code, currency, dr_cr, amount)
                        values (?, ?, '2026-01-30', '001', '5900', 'IDR', ?, ?::numeric)
                        """)
                .params(journalNo, lineNo, side, amount).update();
    }

    @Test
    void anAccountCannotBeOverdrawn() {
        assertThatThrownBy(() -> jdbc.sql("update account set ledger_balance = -1 where account_no = '001400000001'").update())
                .hasStackTraceContaining("account_never_overdrawn");
    }
}
