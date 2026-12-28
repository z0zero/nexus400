package io.nexus400.reference.savings;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.command.Operation;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.BatchStep.Part;
import io.nexus400.reference.batch.BatchStep.Tally;
import io.nexus400.reference.batch.StepDriver;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.sql.Connection;
import java.sql.Statement;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Interest, fees and inactivity on the seeded accounts. Friday 2026-01-30 accrues three days, Monday 2026-02-02 one. */
@SandboxTest
@Import(StepDriver.class)
class SavingsStepsIT {

    private static final LocalDate FRIDAY = LocalDate.of(2026, 1, 30);
    private static final LocalDate MONDAY = LocalDate.of(2026, 2, 2);
    private static final String SARI = "001400000005";

    @Autowired
    private Bank bank;
    @Autowired
    private StepDriver steps;
    @Autowired
    private SavingsAccrualStep accrual;
    @Autowired
    private InterestCapitalisationStep capitalisation;
    @Autowired
    private MonthlyFeeStep fees;
    @Autowired
    private DormancyStep dormancy;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private DataSource dataSource;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private List<String> rows(String sql) {
        return jdbc.sql(sql).query(String.class).list();
    }

    private List<String> journals(String txnCode) {
        return rows("""
                select l.branch_code || ' ' || l.gl_code || ' ' || l.currency || ' ' || l.dr_cr || ' ' || l.amount
                from v_journal_line l where l.txn_code = '%s' order by l.journal_no, l.line_no
                """.formatted(txnCode));
    }

    private String accrued(String accountNo) {
        return jdbc.sql("select accrued_interest || ' ' || accrued_posted from account where account_no = ?").param(accountNo)
                .query(String.class).single();
    }

    private String status(String accountNo) {
        return jdbc.sql("select status from account where account_no = ?").param(accountNo).query(String.class).single();
    }

    @Test
    void interestIsPostedOncePerBranchAndCurrency() {
        assertThat(steps.run(accrual, FRIDAY)).isEqualTo(new Tally(15, 7));
        assertThat(journals("ACS")).containsExactly(
                "001 5010 EUR D 0.01", "001 2100 EUR C 0.01",
                "001 5010 IDR D 3542.00", "001 2100 IDR C 3542.00",
                "001 5010 SGD D 0.01", "001 2100 SGD C 0.01",
                "001 5010 USD D 0.02", "001 2100 USD C 0.02",
                "002 5010 IDR D 2024.00", "002 2100 IDR C 2024.00",
                "002 5010 USD D 0.10", "002 2100 USD C 0.10",
                "003 5010 IDR D 35195.00", "003 2100 IDR C 35195.00");
        assertThat(rows("select distinct maker || ' ' || channel || ' ' || origin_branch from v_journal where txn_code = 'ACS'"))
                .containsExactly("BATCH BATCH 000");
        assertThat(accrued("001400000001")).isEqualTo("1541.095890 1541.00");
        assertThat(accrued("001400000006")).as("a dormant account earns interest").isEqualTo("82.191781 82.00");
        assertThat(rows("""
                select days || ' ' || balance || ' ' || rate || ' ' || accrued || ' ' || posted_delta from interest_accrual
                where account_no = '001400000002'
                """)).containsExactly("3 7800000.00 0.500000 320.547945 321.00");
        bank.assertReconciled();
    }

    /** 300 EUR: 0.006164 is posted as 0.01. One more day makes 0.008219, which is 0.01 again. */
    @Test
    void fractionsCarryOverToTheNextDay() {
        steps.run(accrual, FRIDAY);
        Part euros = new Part("001", "EUR");
        assertThat(steps.run(accrual, MONDAY, euros)).isEqualTo(new Tally(1, 0));
        assertThat(accrued("001420000003")).isEqualTo("0.008219 0.01");
        assertThat(rows("select posted_delta || ' ' || coalesce(journal_no::text, 'none') from interest_accrual where accrual_date = '2026-02-02'"))
                .containsExactly("0.00 none");
        bank.assertReconciled();
    }

    @Test
    void emptyAndClosedAccountsEarnNothing() {
        assertThat(bank.transfer(SARI, "001400000001", "1000000.00").reference()).isNotNull();
        steps.run(accrual, FRIDAY);
        assertThat(accrued(SARI)).isEqualTo("0.000000 0.00");
        assertThat(rows("select account_no from interest_accrual where account_no = '" + SARI + "'")).isEmpty();
    }

    /** The first branch is done when the process dies. The next start finds that work marked and does the rest. */
    @Test
    void anInterruptedStepContinuesWithThePartsThatAreMissing() {
        List<Part> parts = steps.parts(accrual, FRIDAY);
        parts.subList(0, 3).forEach(part -> steps.run(accrual, FRIDAY, part));
        assertThat(steps.run(accrual, FRIDAY)).isEqualTo(new Tally(6, 4));
        assertThat(steps.run(accrual, FRIDAY)).isEqualTo(new Tally(0, 0));
        assertThat(journals("ACS")).hasSize(14);
        assertThat(accrued("001400000001")).isEqualTo("1541.095890 1541.00");

        steps.run(capitalisation, FRIDAY, new Part("001", null));
        assertThat(steps.run(capitalisation, FRIDAY)).isEqualTo(new Tally(5, 5));
        assertThat(steps.run(capitalisation, FRIDAY)).isEqualTo(new Tally(0, 0));

        steps.run(fees, FRIDAY, new Part("001", null));
        assertThat(steps.run(fees, FRIDAY)).isEqualTo(new Tally(4, 4));
        assertThat(steps.run(fees, FRIDAY)).isEqualTo(new Tally(0, 0));
        assertThat(bank.ledger("001400000001")).isEqualTo("12491233.00");
        bank.assertReconciled();
    }

    @Test
    void aSecondMarkerIsRefusedByTheDatabase() {
        steps.run(accrual, FRIDAY);
        steps.run(capitalisation, FRIDAY);
        steps.run(fees, FRIDAY);
        for (String table : List.of("interest_accrual", "interest_capitalisation", "monthly_fee")) {
            assertThatThrownBy(() -> jdbc.sql("insert into " + table + " select * from " + table + " limit 1").update())
                    .as(table).isInstanceOf(DuplicateKeyException.class);
        }
    }

    /** The exempt balance is 7500000. 1541 is taxed with 308, 321 with 64, 230 not at all and 0.10 USD with 0.02. */
    @Test
    void interestIsPaidLessTaxAccountByAccount() {
        steps.run(accrual, FRIDAY);
        assertThat(steps.run(capitalisation, FRIDAY)).isEqualTo(new Tally(15, 15));
        assertThat(rows("select account_no from v_journal_line where txn_code = 'INC' and dr_cr = 'C' and account_no is not null order by journal_no"))
                .hasSize(15).isSorted();
        assertThat(journals("INC")).startsWith(
                "001 2100 IDR D 1541.00", "001 2010 IDR C 1541.00", "001 2010 IDR D 308.00", "001 2200 IDR C 308.00",
                "001 2100 IDR D 321.00", "001 2010 IDR C 321.00", "001 2010 IDR D 64.00", "001 2200 IDR C 64.00",
                "001 2100 IDR D 230.00", "001 2010 IDR C 230.00",
                "001 2100 IDR D 41.00", "001 2010 IDR C 41.00");
        assertThat(bank.ledger("001400000001")).isEqualTo("12501233.00");
        assertThat(bank.ledger("001410000001")).isEqualTo("29300963.00");
        assertThat(bank.ledger("002420000001")).isEqualTo("5000.08");
        assertThat(bank.ledger("003410000001")).isEqualTo("850027946.00");
        assertThat(accrued("001400000001")).isEqualTo("0.000000 0.00");
        assertThat(rows("select gross || ' ' || tax from interest_capitalisation where account_no = '001410000001'"))
                .containsExactly("1204.00 241.00");
        bank.assertReconciled();
    }

    /** 500 SGD earn 0.003425 on one day, which the ledger never saw. The month ends without a payment. */
    @Test
    void aFractionBelowTheSmallestUnitIsDropped() {
        steps.run(accrual, MONDAY, new Part("001", "SGD"));
        assertThat(accrued("001420000002")).isEqualTo("0.003425 0.00");
        assertThat(steps.run(capitalisation, MONDAY)).isEqualTo(new Tally(1, 0));
        assertThat(accrued("001420000002")).isEqualTo("0.000000 0.00");
        assertThat(rows("select gross || ' ' || tax || ' ' || coalesce(journal_no::text, 'none') from interest_capitalisation"))
                .containsExactly("0.00 0.00 none");
        assertThat(bank.ledger("001420000002")).isEqualTo("500.00");
    }

    @Test
    void activeAccountsPayTheFeeOfTheirProduct() {
        assertThat(steps.run(fees, FRIDAY)).isEqualTo(new Tally(10, 10));
        assertThat(journals("FEE")).startsWith("001 2010 IDR D 10000.00", "001 4010 IDR C 10000.00")
                .contains("001 2020 IDR D 25000.00", "003 2020 IDR D 25000.00");
        assertThat(bank.ledger("001400000007")).as("a debit restriction does not protect").isEqualTo("2990000.00");
        assertThat(bank.ledger("001400000006")).as("dormant").isEqualTo("2000000.00");
        assertThat(bank.ledger("001420000001")).as("no fee in this product").isEqualTo("1000.00");
        assertThat(rows("select last_customer_txn_on::text from account where account_no = '002400000002'"))
                .as("a fee is no customer activity").containsExactly("2025-02-03");
        bank.assertReconciled();
    }

    @Test
    void theFeeTakesWhatIsAvailableAndNoMore() {
        assertThat(bank.transfer(SARI, "001400000001", "996000.00").reference()).isNotNull();
        assertThat(bank.transfer("001400000003", "001400000001", "5600000.00").reference()).isNotNull();
        Bank.assertCompleted(bank.execute("CSR01", Operation.HOLD_PLACE, Map.of("accountNo", SARI, "amount", "1000.00", "reason", "Dispute")));
        steps.run(fees, FRIDAY);
        assertThat(bank.ledger(SARI)).isEqualTo("1000.00");
        assertThat(rows("select account_no || ' ' || amount || ' ' || (journal_no is null) from monthly_fee where amount < 10000 order by account_no"))
                .containsExactly("001400000003 0.00 true", SARI + " 3000.00 false");
        bank.assertReconciled();
    }

    /** Day 360 is still in time for an active account, and so is day 1800 for an inactive one. */
    @Test
    void unusedAccountsBecomeInactiveAndThenDormant() {
        Map.of("001400000001", 360, "001400000002", 361, "001400000003", 1800, SARI, 1801, "001410000001", 1801).forEach((accountNo, day) ->
                jdbc.sql("update account set last_customer_txn_on = ? where account_no = ?").params(FRIDAY.minusDays(day - 1L), accountNo).update());
        jdbc.sql("update account set status = 'INACTIVE' where account_no in ('001400000003', '001410000001')").update();
        jdbc.sql("update account set last_customer_txn_on = '2020-01-01' where account_no = '001500000001'").update();

        assertThat(steps.run(dormancy, FRIDAY)).isEqualTo(new Tally(4, 0));
        assertThat(status("001400000001")).isEqualTo("ACTIVE");
        assertThat(status("001400000002")).isEqualTo("INACTIVE");
        assertThat(status("001400000003")).isEqualTo("INACTIVE");
        assertThat(status(SARI)).isEqualTo("DORMANT");
        assertThat(status("001410000001")).isEqualTo("DORMANT");
        assertThat(status("002400000002")).as("last used on 2025-02-03, day 362").isEqualTo("INACTIVE");
        assertThat(status("001500000001")).as("a term deposit").isEqualTo("ACTIVE");
        assertThat(steps.run(dormancy, FRIDAY)).isEqualTo(new Tally(0, 0));
    }

    /** More accounts than one statement locks. Each of the 2500 new ones earns 100000 * 0.5 * 3 / 36500 = 4.109589. */
    @Test
    void aBranchMayHoldManyAccounts() {
        jdbc.sql("""
                        insert into account (account_no, cif_no, branch_code, product_code, control_gl, currency, ledger_balance, opened_on,
                                             last_customer_txn_on)
                        select '003400' || to_char(n, 'FM000000'), '0030000001', '003', 'SAV-REG', '2010', 'IDR', 100000, '2026-01-02',
                               '2026-01-02'
                        from generate_series(1001, 3500) n
                        """).update();
        assertThat(steps.run(accrual, FRIDAY, new Part("003", "IDR"))).isEqualTo(new Tally(2502, 1));
        assertThat(journals("ACS")).containsExactly("003 5010 IDR D 45195.00", "003 2100 IDR C 45195.00");
        assertThat(accrued("003400003500")).isEqualTo("4.109589 4.00");
    }

    /** Services without a posting stay open after the day has closed, so a hold can arrive while fees are charged. */
    @Test
    void aFeeWaitsForAHoldThatIsBeingPlaced() throws Exception {
        duringAnotherTransaction(fees, new Part("001", null), "select 1 from account where account_no = '" + SARI + "' for update",
                "insert into account_hold (account_no, amount, reason, placed_by) values ('" + SARI + "', 997000, 'Dispute', 'CSR01')");
        assertThat(rows("select amount::text from monthly_fee where account_no = '" + SARI + "'")).containsExactly("3000.00");
        assertThat(rows("select available_balance::text from v_account where account_no = '" + SARI + "'")).containsExactly("0.00");
    }

    @Test
    void aReactivationWinsAgainstTheEndOfDay() throws Exception {
        duringAnotherTransaction(dormancy, Part.WHOLE_BANK,
                "update account set last_customer_txn_on = '2026-01-30', reactivated_on = '2026-01-30' where account_no = '002400000002'");
        assertThat(status("002400000002")).isEqualTo("ACTIVE");
    }

    /** Starts the step while the statements are uncommitted and commits them once the step waits for their locks. */
    private void duringAnotherTransaction(BatchStep step, Part part, String... statements) throws Exception {
        try (Connection other = dataSource.getConnection(); Statement statement = other.createStatement()) {
            other.setAutoCommit(false);
            for (String sql : statements) {
                statement.execute(sql);
            }
            CompletableFuture<Tally> running = CompletableFuture.supplyAsync(() -> steps.run(step, FRIDAY, part));
            try {
                Awaitility.await().until(() -> running.isDone() || blockedBackends() == 1);
                assertThat(running).as("the step has to wait").isNotDone();
            } finally {
                other.commit();
            }
            running.get(10, TimeUnit.SECONDS);
        }
    }

    private long blockedBackends() {
        return jdbc.sql("select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")
                .query(Long.class).single();
    }
}
