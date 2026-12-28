package io.nexus400.reference.batch;

import static io.nexus400.support.Bank.assertCompleted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Interest, fees, inactivity and the year-end close inside the batches they belong to. */
@SandboxTest
class InterestBatchIT {

    private static final String MONTH_END = "2026-01-30";
    private static final String YEAR_END = "2026-12-31";

    @Autowired
    private Bank bank;
    @Autowired
    private SandboxControl sandbox;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private long journals(String txnCode) {
        return jdbc.sql("select count(*) from journal where txn_code = ?").param(txnCode).query(Long.class).single();
    }

    private String tally(String step) {
        return jdbc.sql("select step_status || ' ' || item_count || ' ' || journal_count from v_batch_step where step_name = ?")
                .param(step).query(String.class).single();
    }

    private List<String> ledgers() {
        return jdbc.sql("""
                        select account_no || ' ' || ledger_balance from account
                        where product_code in ('SAV-REG', 'GIR-REG', 'SAV-FCY') order by account_no
                        """).query(String.class).list();
    }

    private static final List<String> AFTER_JANUARY = List.of(
            "001400000001 12491233.00", "001400000002 7790257.00", "001400000003 5590230.00", "001400000005 990041.00",
            "001400000006 2000082.00", "001400000007 2990123.00", "001410000001 29275963.00", "001420000001 1000.02",
            "001420000002 500.01", "001420000003 300.01", "002400000001 14991479.00", "002400000002 4250175.00",
            "002420000001 5000.08", "003400000001 6390263.00", "003410000001 850002946.00");

    @Test
    void aMonthEndPaysInterestAndChargesFees() {
        bank.closeSeededTill();
        assertCompleted(bank.batch("EOD", MONTH_END));
        assertThat(tally("SAVINGS_ACCRUAL")).isEqualTo("COMPLETED 15 7");
        assertThat(tally("DORMANCY")).isEqualTo("COMPLETED 1 0");
        assertCompleted(bank.batch("EOM", MONTH_END));
        assertThat(tally("INTEREST_CAPITALISATION")).isEqualTo("COMPLETED 15 15");
        assertThat(tally("MONTHLY_FEE")).as("002400000002 has become inactive").isEqualTo("COMPLETED 9 9");
        assertThat(ledgers()).isEqualTo(AFTER_JANUARY);
        bank.assertReconciled();
    }

    @Test
    void stepsThatStoppedOrLostTheirRecordNeverPostTwice() {
        bank.closeSeededTill();
        bank.batchFailingAt("SAVINGS_ACCRUAL", "EOD", MONTH_END);
        assertThat(journals("ACS")).isZero();
        assertThat(bank.count("interest_accrual")).isZero();
        bank.batchFailingAt("RECONCILE", "EOD", MONTH_END);
        bank.forgetCompletionOf("SAVINGS_ACCRUAL");
        bank.forgetCompletionOf("DORMANCY");
        assertCompleted(bank.batch("EOD", MONTH_END));
        assertThat(journals("ACS")).isEqualTo(7);

        bank.batchFailingAt("MONTHLY_FEE", "EOM", MONTH_END);
        assertThat(journals("INC")).isEqualTo(15);
        assertThat(journals("FEE")).isZero();
        bank.batchFailingAt("RECONCILE", "EOM", MONTH_END);
        bank.forgetCompletionOf("INTEREST_CAPITALISATION");
        bank.forgetCompletionOf("MONTHLY_FEE");
        assertCompleted(bank.batch("EOM", MONTH_END));
        assertThat(journals("INC")).isEqualTo(15);
        assertThat(journals("FEE")).isEqualTo(9);
        assertThat(ledgers()).isEqualTo(AFTER_JANUARY);
        bank.assertReconciled();
    }

    /**
     * 2026-12-31 accrues four days. Branch 003 pays 46575 + 351 = 46926 of interest and earns 25000 + 10000 in fees, which
     * leaves a loss of 11926.
     */
    @Test
    void aYearEndClosesTheResultOnce() {
        sandbox.reset(new SeedOverrides(LocalDate.of(2026, 12, 31), true));
        assertCompleted(bank.batch("EOD", YEAR_END));
        assertCompleted(bank.batch("EOM", YEAR_END));
        bank.batchFailingAt("RECONCILE", "EOY", YEAR_END);
        bank.forgetCompletionOf("PL_CLOSE");
        assertCompleted(bank.batch("EOY", YEAR_END));
        assertThat(journals("YEC")).isEqualTo(7);
        assertThat(jdbc.sql("""
                        select gl_code || ' ' || dr_cr || ' ' || amount from v_journal_line
                        where txn_code = 'YEC' and branch_code = '003' order by journal_no, line_no
                        """).query(String.class).list()).containsExactly("4010 D 35000.00", "5010 C 46926.00", "3020 D 11926.00");
        assertThat(jdbc.sql("select count(*) from v_gl_snapshot where batch_kind = 'EOY' and gl_code like '5%' and closing_balance <> 0")
                .query(Long.class).single()).isZero();
        bank.assertReconciled();
    }
}
