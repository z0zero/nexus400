package io.nexus400.reference.deposit;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.batch.EmptySteps;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Daily interest and maturity. The seeded deposit holds 10,000,000 at 3.25 % from 2 January to 2 February 2026, pays to 001400000001
 * and has 24932 posted. Its 31 days earn 27602.74, so 27603 before and 22082 after 20 % tax.
 */
@SandboxTest
@Import(EmptySteps.class)
class TermDepositBatchIT {

    private static final String SAVINGS = "001400000001";
    private static final String DEPOSIT = "001500000001";
    private static final String SEED_DAY = "2026-01-30";
    private static final String MATURITY = "2026-02-02";
    private static final String DAY_AFTER = "2026-02-03";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private DataSource dataSource;
    @Autowired
    private SandboxControl sandbox;

    private long lastSeededJournal;

    @BeforeEach
    void reset() {
        startOn(SEED_DAY);
    }

    private void startOn(String businessDate) {
        lastSeededJournal = sandbox.reset(new SeedOverrides(LocalDate.parse(businessDate), true)).lastJournalNo();
    }

    private CommandResult batch(String kind, String businessDate) {
        return bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", kind, "businessDate", businessDate));
    }

    private void failAt(String kind, String businessDate, String step) {
        assertRefused(bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", kind, "businessDate", businessDate, "failAtStep", step)),
                ErrorCode.BATCH_STEP_FAILED);
    }

    /** As if the process had died after the work of the step was committed, but before the step was completed. */
    private void forgetCompletionOf(String step) {
        assertThat(jdbc.sql("""
                        update batch_step set status = 'RUNNING'
                        where step_name = ? and run_id = (select run_id from batch_run where status = 'FAILED')
                        """).param(step).update()).isEqualTo(1);
    }

    private void instruct(String instruction) {
        assertCompleted(bank.execute(TELLER, Operation.TD_INSTRUCTION, Map.of("accountNo", DEPOSIT, "instruction", instruction)));
    }

    private String deposit() {
        return jdbc.sql("""
                        select concat_ws(' ', td_status, principal, rate, term_months, start_date, maturity_date, accrued_posted,
                                         rollover_count)
                        from v_term_deposit where account_no = ?
                        """).param(DEPOSIT).query(String.class).single();
    }

    private List<String> lines(String txnCode) {
        return jdbc.sql("""
                        select concat_ws(' ', l.branch_code, l.gl_code, l.account_no, l.dr_cr, l.amount)
                        from journal_line l join journal j on j.journal_no = l.journal_no where j.txn_code = ? and j.journal_no > ?
                        order by j.journal_no, l.line_no
                        """).params(txnCode, lastSeededJournal).query(String.class).list();
    }

    /** No month end lies between this day and the next one, so interest and fees of other accounts cannot disturb the balances. */
    private void closeTheMaturityDate() {
        startOn(MATURITY);
        assertCompleted(batch("EOD", MATURITY));
    }

    @Test
    void theEndOfDayAccruesUpToTheNextBusinessDateButNotBeyondMaturity() {
        assertCompleted(batch("EOD", SEED_DAY));
        assertThat(lines("ACT")).containsExactly("001 5020 D 2671.00", "001 2100 C 2671.00");
        assertThat(jdbc.sql("select concat_ws(' ', days, balance, rate, accrued, posted_delta) from interest_accrual where account_no = ?")
                .param(DEPOSIT).query(String.class).single()).isEqualTo("31 10000000.00 3.250000 27602.739726 2671.00");
        assertThat(jdbc.sql("select accrued_interest || ' ' || accrued_posted from account where account_no = ?").param(DEPOSIT)
                .query(String.class).single()).isEqualTo("27602.739726 27603.00");
        bank.assertReconciled();
    }

    @ParameterizedTest
    @CsvSource({
        "PAYOUT, 22522082.00, 0.00, MATURED 10000000.00 3.250000 1 2026-01-02 2026-02-02 0.00 0",
        "ROLLOVER_PRINCIPAL, 12522082.00, 10000000.00, ACTIVE 10000000.00 3.250000 1 2026-02-02 2026-03-02 0.00 1",
        "ROLLOVER_ALL, 12500000.00, 10022082.00, ACTIVE 10022082.00 3.250000 1 2026-02-02 2026-03-02 0.00 1"
    })
    void maturityFollowsTheInstructionGivenLast(String instruction, String savings, String balance, String state) {
        closeTheMaturityDate();
        instruct(instruction);
        assertCompleted(batch("SOD", DAY_AFTER));

        assertThat(deposit()).isEqualTo(state);
        assertThat(bank.ledger(SAVINGS)).isEqualTo(savings);
        assertThat(bank.ledger(DEPOSIT)).isEqualTo(balance);
        assertThat(jdbc.sql("select concat_ws(' ', maturity_date, processed_on, instruction, gross, tax) from term_deposit_cycle")
                .query(String.class).list()).containsExactly("2026-02-02 2026-02-03 " + instruction + " 27603.00 5521.00");
        assertThat(jdbc.sql("select status from account where account_no = ?").param(DEPOSIT).query(String.class).single())
                .isEqualTo("PAYOUT".equals(instruction) ? "CLOSED" : "ACTIVE");
        bank.assertReconciled();
    }

    @Test
    void aPayoutIsOneJournalAndReachesALinkedAccountInAnyState() {
        closeTheMaturityDate();
        instruct("PAYOUT");
        jdbc.sql("update account set status = 'DORMANT', restriction = 'ALL' where account_no = ?").param(SAVINGS).update();
        assertCompleted(batch("SOD", DAY_AFTER));
        assertThat(lines("TDM")).containsExactly("001 2100 D 27603.00", "001 2010 001400000001 C 27603.00",
                "001 2010 001400000001 D 5521.00", "001 2200 C 5521.00",
                "001 2030 001500000001 D 10000000.00", "001 2010 001400000001 C 10000000.00");
    }

    @Test
    void aRolloverTakesTheRateOfTheProductAndNotTheOldOne() {
        closeTheMaturityDate();
        jdbc.sql("update term_deposit set rate = 4.5 where account_no = ?").param(DEPOSIT).update();
        assertCompleted(batch("SOD", DAY_AFTER));
        assertThat(deposit()).startsWith("ACTIVE 10000000.00 3.250000 1 2026-02-02");
    }

    @Test
    void aRepeatedAccrualFindsNothingLeftToDo() {
        failAt("EOD", SEED_DAY, "DORMANCY");
        forgetCompletionOf("TD_ACCRUAL");
        assertCompleted(batch("EOD", SEED_DAY));
        assertThat(lines("ACT")).hasSize(2);
        assertThat(bank.count("interest_accrual where account_no = '" + DEPOSIT + "'")).isEqualTo(1);
        bank.assertReconciled();
    }

    /**
     * On 1 April two cycles are overdue. One start of day finishes only the first, also when its step is repeated. The second
     * runs from 2 February to 2 March, earns 28 days at the next end of day (24931.51) and is finished at the following start.
     */
    @Test
    void anOverdueDepositMaturesOncePerStartOfDay() {
        startOn("2026-04-01");
        assertCompleted(batch("EOD", "2026-04-01"));
        failAt("SOD", "2026-04-02", "LOAN_DUE");
        forgetCompletionOf("TD_MATURITY");
        assertCompleted(batch("SOD", "2026-04-02"));
        assertThat(deposit()).isEqualTo("ACTIVE 10000000.00 3.250000 1 2026-02-02 2026-03-02 0.00 1");
        assertThat(bank.count("journal where txn_code = 'TDM'")).isEqualTo(1);

        assertCompleted(batch("EOD", "2026-04-02"));
        assertThat(deposit()).endsWith("24932.00 1");
        assertCompleted(batch("SOD", "2026-04-06"));
        assertThat(deposit()).isEqualTo("ACTIVE 10000000.00 3.250000 1 2026-03-02 2026-04-02 0.00 2");
        assertThat(bank.count("term_deposit_cycle")).isEqualTo(2);
        bank.assertReconciled();
    }

    /** The business day after 15 January is the 19th, 17 days after the start: 15136.99 instead of the 24932 already posted. */
    @Test
    void aBusinessDayMovedBackReturnsTheSurplusOfTheSeed() {
        startOn("2026-01-15");
        assertCompleted(batch("EOD", "2026-01-15"));
        assertThat(lines("ACT")).containsExactly("001 2100 D 9795.00", "001 5020 C 9795.00");
        bank.assertReconciled();
    }

    @Test
    void anInstructionThatGetsThereFirstDecidesTheMaturity() throws Exception {
        closeTheMaturityDate();
        CommandResult opened = Rival.overtakes(dataSource, () -> batch("SOD", DAY_AFTER),
                "select 1 from account where account_no = '" + DEPOSIT + "' for no key update",
                "update term_deposit set instruction = 'PAYOUT' where account_no = '" + DEPOSIT + "'");
        assertCompleted(opened);
        assertThat(deposit()).startsWith("MATURED");
    }
}
