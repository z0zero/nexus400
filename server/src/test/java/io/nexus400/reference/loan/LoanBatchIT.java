package io.nexus400.reference.loan;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.batch.EmptySteps;
import io.nexus400.reference.deposit.Rival;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Falling due and collection of the seeded loan, which is settled from 001400000002 with a balance of 7,800,000. */
@SandboxTest
@Import(EmptySteps.class)
class LoanBatchIT {

    private static final String LOAN = "001700000001";
    private static final String SETTLEMENT = "001400000002";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private DataSource dataSource;
    @Autowired
    private SandboxControl sandbox;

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

    /** The dates used here have no month end after them, so interest and fees of other accounts cannot disturb the balances. */
    private void startOn(String businessDate) {
        sandbox.reset(new SeedOverrides(LocalDate.parse(businessDate), true));
    }

    /** The first instalment, due on 2 February, is recognised at the start of the 3rd. */
    private void openTheThirdOfFebruary() {
        startOn("2026-02-02");
        assertCompleted(batch("EOD", "2026-02-02"));
        assertCompleted(batch("SOD", "2026-02-03"));
    }

    private List<String> lines(String txnCode) {
        return jdbc.sql("""
                        select concat_ws(' ', l.branch_code, l.gl_code, l.account_no, l.dr_cr, l.amount)
                        from journal_line l join journal j on j.journal_no = l.journal_no where j.txn_code = ?
                        order by j.journal_no, l.line_no
                        """).param(txnCode).query(String.class).list();
    }

    private List<String> instalments(String state) {
        return jdbc.sql("select concat_ws(' ', instalment_no, penalty, recognised_on, paid_on) from v_loan_instalment"
                        + " where account_no = ? and instalment_status = ? order by instalment_no")
                .params(LOAN, state).query(String.class).list();
    }

    @Test
    void anInstalmentFallsDueAndIsCollectedOnTheSameDay() {
        openTheThirdOfFebruary();
        assertThat(lines("LNI")).containsExactly("001 1210 D 120000.00", "001 4020 C 120000.00");
        assertThat(instalments("DUE")).containsExactly("1 2026-02-03");
        bank.assertReconciled();

        assertCompleted(batch("EOD", "2026-02-03"));
        assertThat(lines("LNR")).containsExactly("001 2010 001400000002 D 1066185.00", "001 1210 C 120000.00",
                "001 1200 001700000001 C 946185.00");
        assertThat(instalments("PAID")).containsExactly("1 0.00 2026-02-03 2026-02-03");
        assertThat(bank.ledger(SETTLEMENT)).isEqualTo("6733815.00");
        assertThat(bank.ledger(LOAN)).isEqualTo("11053815.00");
        bank.assertReconciled();
    }

    @Test
    void aRepeatedStepRecognisesAndCollectsNothingTwice() {
        startOn("2026-02-02");
        assertCompleted(batch("EOD", "2026-02-02"));
        failAt("SOD", "2026-02-03", "OPEN_DAY");
        forgetCompletionOf("LOAN_DUE");
        assertCompleted(batch("SOD", "2026-02-03"));
        assertThat(lines("LNI")).hasSize(2);

        failAt("EOD", "2026-02-03", "SAVINGS_ACCRUAL");
        forgetCompletionOf("LOAN_AUTODEBIT");
        assertCompleted(batch("EOD", "2026-02-03"));
        assertThat(lines("LNR")).hasSize(3);
        assertThat(bank.ledger(SETTLEMENT)).isEqualTo("6733815.00");
        bank.assertReconciled();
    }

    @ParameterizedTest
    @ValueSource(strings = {"restriction = 'DEBIT'", "restriction = 'ALL'", "status = 'INACTIVE'", "status = 'DORMANT'"})
    void aBlockedSettlementAccountLeavesTheInstalmentDue(String change) {
        openTheThirdOfFebruary();
        jdbc.sql("update account set " + change + " where account_no = ?").param(SETTLEMENT).update();
        assertCompleted(batch("EOD", "2026-02-03"));
        assertThat(instalments("DUE")).containsExactly("1 2026-02-03");
        assertThat(bank.ledger(SETTLEMENT)).isEqualTo("7800000.00");
        bank.assertReconciled();
    }

    /**
     * The first instalment is 28 days late and costs 1066185 + 4089 = 1070274, the second was recognised today and costs 1066185. An
     * available balance that covers only the second one must not be used for it.
     */
    @ParameterizedTest
    @CsvSource({"1066185, 0", "1070273, 0", "1070274, 1", "2136458, 1", "2136459, 2"})
    void collectionStopsAtTheFirstInstalmentThatIsNotCovered(BigDecimal available, int collected) {
        startOn("2026-03-02");
        assertCompleted(batch("EOD", "2026-03-02"));
        assertCompleted(batch("SOD", "2026-03-03"));
        assertThat(jdbc.sql("update loan_instalment set recognised_on = '2026-02-03' where account_no = ? and instalment_no = 1")
                .param(LOAN).update()).isEqualTo(1);
        assertCompleted(bank.execute("CSR01", Operation.HOLD_PLACE, Map.of("accountNo", SETTLEMENT,
                "amount", new BigDecimal("7800000").subtract(available).toPlainString(), "reason", "Dispute")));

        assertCompleted(batch("EOD", "2026-03-03"));
        assertThat(instalments("PAID")).isEqualTo(List.of("1 4089.00 2026-02-03 2026-03-03", "2 0.00 2026-03-03 2026-03-03")
                .subList(0, collected));
        assertThat(instalments("DUE")).hasSize(2 - collected);
        bank.assertReconciled();
    }

    /** All twelve instalments are overdue at once: 12000000 principal and 794226 interest. */
    @Test
    void theLastInstalmentClosesTheLoan() {
        startOn("2027-01-04");
        assertPosted(bank.transfer("001410000001", SETTLEMENT, "10000000.00"));
        assertCompleted(batch("EOD", "2027-01-04"));
        assertCompleted(batch("SOD", "2027-01-06"));
        assertThat(instalments("DUE")).hasSize(12);
        assertCompleted(batch("EOD", "2027-01-06"));

        assertThat(instalments("PAID")).hasSize(12);
        assertThat(bank.ledger(SETTLEMENT)).isEqualTo("5005774.00");
        assertThat(jdbc.sql("select l.status || ' ' || a.status || ' ' || a.ledger_balance || ' ' || a.closed_on"
                + " from loan l join account a using (account_no) where account_no = ?").param(LOAN).query(String.class).single())
                .isEqualTo("PAID_OFF CLOSED 0.00 2027-01-06");
        assertRefused(bank.execute(TELLER, Operation.LOAN_REPAY, Map.of("loanAccountNo", LOAN, "fromAccountNo", SETTLEMENT)),
                ErrorCode.BUSINESS_DAY_CLOSED);
        bank.assertReconciled();
    }

    /** Restrictions and holds may still be placed while the day is closing. */
    @Test
    void aRestrictionThatGetsThereFirstStopsTheCollection() throws Exception {
        openTheThirdOfFebruary();
        assertCompleted(Rival.overtakes(dataSource, () -> batch("EOD", "2026-02-03"),
                "update account set restriction = 'DEBIT' where account_no = '" + SETTLEMENT + "'"));
        assertThat(instalments("DUE")).hasSize(1);
        assertThat(bank.ledger(SETTLEMENT)).isEqualTo("7800000.00");
    }
}
