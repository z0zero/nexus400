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
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** The database refuses what the engine would never do, even for someone with direct SQL access. */
@SandboxTest
class LedgerGuardIT {

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Database database;
    @Autowired
    private PlatformTransactionManager transactionManager;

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
        assertThatThrownBy(() -> insertJournal("1000.00", "999.00", 2)).hasStackTraceContaining("is not balanced");
        assertThatThrownBy(() -> insertJournal("1000.00", "1000.00", 3)).hasStackTraceContaining("does not have 3 lines");
        assertThat(jdbc.sql("select count(*) from journal where journal_no = 99999").query(Long.class).single()).isZero();
        insertJournal("1000.00", "1000.00", 2);
    }

    private void insertJournal(String debit, String credit, int lineCount) {
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            jdbc.sql("""
                            insert into journal (journal_no, txn_code, business_date, value_date, origin_branch, channel, maker, amount,
                                                 currency, line_count)
                            values (99999, 'GLJ', '2026-01-30', '2026-01-30', '001', 'TELLER', 'FINANCE01', 1000, 'IDR', ?)
                            """)
                    .param(lineCount).update();
            jdbc.sql("""
                            insert into journal_line (journal_no, line_no, business_date, branch_code, gl_code, currency, dr_cr, amount)
                            values (99999, 1, '2026-01-30', '001', '5900', 'IDR', 'D', ?::numeric),
                                   (99999, 2, '2026-01-30', '001', '1990', 'IDR', 'C', ?::numeric)
                            """)
                    .params(debit, credit).update();
        });
    }

    @Test
    void aPostedJournalAcceptsNoFurtherLines() {
        assertThatThrownBy(() -> jdbc.sql("""
                        insert into journal_line (journal_no, line_no, business_date, branch_code, gl_code, currency, dr_cr, amount)
                        values (40019, 3, '2026-01-30', '001', '5900', 'IDR', 'D', 1), (40019, 4, '2026-01-30', '001', '1990', 'IDR', 'C', 1)
                        """).update()).hasStackTraceContaining("not open for lines");
    }

    @Test
    void anAccountCannotBeOverdrawn() {
        assertThatThrownBy(() -> jdbc.sql("update account set ledger_balance = -1 where account_no = '001400000001'").update())
                .hasStackTraceContaining("account_never_overdrawn");
    }
}
