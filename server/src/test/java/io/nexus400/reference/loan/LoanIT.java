package io.nexus400.reference.loan;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.batch.EmptySteps;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Granting, repaying and ending loans. The seeded loan of 12,000,000 at 12 % and 5 % penalty has its first instalment of
 * 946185 + 120000 on 2 February 2026 and is settled from 001400000002.
 */
@SandboxTest
@Import(EmptySteps.class)
class LoanIT {

    private static final String LOAN = "001700000001";
    private static final String SETTLEMENT = "001400000002";
    private static final String GIRO = "001410000001";
    private static final String OFFICER = "LOANOFC01";
    private static final String MANAGER = "BRMGR01";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private SandboxControl sandbox;

    @BeforeEach
    void reset() {
        sandbox.reset(new SeedOverrides(null, true));
    }

    private CommandResult originate(String user, String cifNo, String product, String principal, int months, String settlement) {
        return bank.execute(user, Operation.LOAN_ORIGINATE, Map.of("cifNo", cifNo, "productCode", product, "principal", principal,
                "termMonths", months, "settlementAccountNo", settlement));
    }

    private CommandResult settle(Operation operation, String user, String loan, String from) {
        return bank.execute(user, operation, Map.of("loanAccountNo", loan, "fromAccountNo", from));
    }

    private void batch(String kind, String businessDate) {
        assertCompleted(bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", kind, "businessDate", businessDate)));
    }

    /**
     * The first instalment was due on 2 February and recognised on the 3rd. It could not be collected, so on the 4th it is one day
     * late. No month end lies in between, so interest and fees of other accounts cannot disturb the balances.
     */
    private void openTheDayAfterAMissedInstalment() {
        sandbox.reset(new SeedOverrides(LocalDate.of(2026, 2, 2), true));
        jdbc.sql("update account set restriction = 'DEBIT' where account_no = ?").param(SETTLEMENT).update();
        batch("EOD", "2026-02-02");
        batch("SOD", "2026-02-03");
        batch("EOD", "2026-02-03");
        batch("SOD", "2026-02-04");
    }

    private String text(String sql, Object... parameters) {
        return jdbc.sql(sql).params(parameters).query(String.class).single();
    }

    private List<String> lines(String reference) {
        return jdbc.sql("""
                        select l.branch_code || ' ' || l.gl_code || ' ' || l.dr_cr || ' ' || l.amount
                        from journal_line l join journal j on j.journal_no = l.journal_no where j.reference = ? order by l.line_no
                        """).param(reference).query(String.class).list();
    }

    private List<String> instalments(String loan, int count) {
        return jdbc.sql("""
                        select concat_ws(' ', instalment_no, due_date, principal, interest, penalty, instalment_status, paid_on)
                        from v_loan_instalment where account_no = ? order by instalment_no fetch first ? rows only
                        """).params(loan, count).query(String.class).list();
    }

    @Test
    void anApprovedLoanIsPaidOutWithItsPlanAndLessItsFee() {
        CommandResult request = originate(OFFICER, "0010000003", "LN-ANN", "6000000.00", 3, "001400000003");
        assertThat(bank.count("loan")).isEqualTo(1);
        CommandResult granted = bank.approve(MANAGER, request);
        assertPosted(granted);
        assertThat(lines(granted.reference())).containsExactly("001 1200 D 6000000.00", "001 2010 C 6000000.00", "001 2010 D 60000.00",
                "001 4010 C 60000.00");

        String accountNo = granted.result().required("accountNo").stringValue();
        assertThat(accountNo).isEqualTo("001700000002");
        assertThat(text("""
                select concat_ws(' ', cif_no, branch_code, product_code, settlement_account_no, principal, outstanding, rate, penalty_rate,
                                 term_months, start_date, payment, loan_status)
                from v_loan where account_no = ?
                """, accountNo)).isEqualTo("0010000003 001 LN-ANN 001400000003 6000000.00 6000000.00 12.000000 5.000000 3 2026-01-30"
                        + " 2040133.00 ACTIVE");
        assertThat(instalments(accountNo, 99)).containsExactly("1 2026-02-28 1980133.00 60000.00 SCHEDULED",
                "2 2026-03-30 1999934.00 40199.00 SCHEDULED", "3 2026-04-30 2019933.00 20199.00 SCHEDULED");
        assertThat(bank.ledger("001400000003")).isEqualTo("11540000.00");
        bank.assertReconciled();
    }

    /** Every case but the last also violates a later rule, so the answer shows which rule is looked at first. */
    @ParameterizedTest
    @CsvSource({
        "LOANOFC01, 0010009999, SAV-REG, 1.50, 99, 001400009999, CUSTOMER_NOT_FOUND",
        "LOANOFC01, 0020000003, SAV-REG, 1.50, 99, 001400009999, CUSTOMER_INACTIVE",
        "LOANOFC01, 0010000003, SAV-REG, 1.50, 99, 001400009999, PRODUCT_NOT_ELIGIBLE",
        "LOANOFC01, 0010000003, LN-ANN, 1.50, 99, 001400009999, ACCOUNT_NOT_FOUND",
        "LOANOFC01, 0010000003, LN-ANN, 1.50, 99, 001400000006, PRODUCT_NOT_ELIGIBLE",
        "LOANOFC01, 0010000002, LN-ANN, 1.50, 99, 001700000001, PRODUCT_NOT_ELIGIBLE",
        "LOANOFC01, 0010000006, LN-ANN, 1.50, 99, 001400000006, ACCOUNT_DORMANT",
        "LOANOFC01, 0010000007, LN-ANN, 1.50, 99, 001400000007, ACCOUNT_RESTRICTED",
        "LOANOFC01, 0010000001, LN-ANN, 1.50, 99, 001420000001, CURRENCY_MISMATCH",
        "LOANOFC21, 0010000003, LN-ANN, 1.50, 99, 001400000003, AMOUNT_SCALE",
        "LOANOFC21, 0010000003, LN-ANN, 999999.00, 12, 001400000003, LOAN_TERMS_INVALID",
        "LOANOFC21, 0010000003, LN-ANN, 500000001.00, 12, 001400000003, LOAN_TERMS_INVALID",
        "LOANOFC21, 0010000003, LN-ANN, 1000000.00, 2, 001400000003, LOAN_TERMS_INVALID",
        "LOANOFC21, 0010000003, LN-ANN, 1000000.00, 61, 001400000003, LOAN_TERMS_INVALID",
        "LOANOFC21, 0010000003, LN-ANN, 1000000.00, 60, 001400000003, BRANCH_SCOPE"
    })
    void anApplicationIsRefusedInTheOrderOfTheContract(String user, String cifNo, String product, String principal, int months,
            String settlement, ErrorCode expected) {
        assertRefused(originate(user, cifNo, product, principal, months, settlement), expected);
        assertThat(bank.count("approval")).isZero();
    }

    @Test
    void repaymentChecksTheLoanBeforeTheAccountThatPays() {
        for (Operation operation : List.of(Operation.LOAN_REPAY, Operation.LOAN_PAYOFF)) {
            assertRefused(settle(operation, TELLER, "001700009999", "001400009999"), ErrorCode.ACCOUNT_NOT_FOUND);
            assertRefused(settle(operation, TELLER, SETTLEMENT, "001400009999"), ErrorCode.LOAN_NOT_ACTIVE);
        }
        assertRefused(settle(Operation.LOAN_REPAY, TELLER, LOAN, "001400009999"), ErrorCode.NO_INSTALMENT_DUE);
        assertRefused(settle(Operation.LOAN_PAYOFF, TELLER, LOAN, "001400009999"), ErrorCode.ACCOUNT_NOT_FOUND);
        assertRefused(settle(Operation.LOAN_PAYOFF, TELLER, LOAN, LOAN), ErrorCode.PRODUCT_NOT_ELIGIBLE);
        assertRefused(settle(Operation.LOAN_PAYOFF, TELLER, LOAN, "001400000007"), ErrorCode.ACCOUNT_RESTRICTED);
        assertRefused(settle(Operation.LOAN_PAYOFF, TELLER, LOAN, "001420000001"), ErrorCode.CURRENCY_MISMATCH);
        assertRefused(settle(Operation.LOAN_PAYOFF, TELLER, LOAN, SETTLEMENT), ErrorCode.INSUFFICIENT_FUNDS);
    }

    /** One day late: (946185 + 120000) * 5 / 36500 = 146.05. */
    @Test
    void anOverdueInstalmentIsRepaidWithItsPenalty() {
        openTheDayAfterAMissedInstalment();
        assertRefused(settle(Operation.LOAN_REPAY, TELLER, LOAN, SETTLEMENT), ErrorCode.ACCOUNT_RESTRICTED);
        assertRefused(settle(Operation.LOAN_REPAY, TELLER, LOAN, "001420000001"), ErrorCode.CURRENCY_MISMATCH);
        assertRefused(settle(Operation.LOAN_REPAY, TELLER, LOAN, "001400000005"), ErrorCode.INSUFFICIENT_FUNDS);

        CommandResult repaid = settle(Operation.LOAN_REPAY, TELLER, LOAN, GIRO);
        assertPosted(repaid);
        assertThat(lines(repaid.reference())).containsExactly("001 2020 D 1066331.00", "001 1210 C 120000.00", "001 1200 C 946185.00",
                "001 4030 C 146.00");
        assertThat(instalments(LOAN, 2)).containsExactly("1 2026-02-02 946185.00 120000.00 146.00 PAID 2026-02-04",
                "2 2026-03-02 955647.00 110538.00 SCHEDULED");
        assertThat(text("select paid_reference from v_loan_instalment where account_no = ? and instalment_no = 1", LOAN))
                .isEqualTo(repaid.reference());
        assertThat(bank.ledger(LOAN)).isEqualTo("11053815.00");
        assertRefused(settle(Operation.LOAN_REPAY, TELLER, LOAN, GIRO), ErrorCode.NO_INSTALMENT_DUE);
        bank.assertReconciled();
    }

    /** Principal 12000000, interest due 120000, two days since the due date 11053815 * 12 * 2 / 36500 = 7268.26, and 146 penalty. */
    @Test
    void aPayoffSettlesWhatIsDueAndCancelsTheRest() {
        openTheDayAfterAMissedInstalment();
        CommandResult paid = settle(Operation.LOAN_PAYOFF, TELLER, LOAN, GIRO);
        assertPosted(paid);
        assertThat(lines(paid.reference())).containsExactly("001 2020 D 12127414.00", "001 1200 C 12000000.00", "001 1210 C 120000.00",
                "001 4020 C 7268.00", "001 4030 C 146.00");
        assertThat(instalments(LOAN, 2)).containsExactly("1 2026-02-02 946185.00 120000.00 146.00 PAID 2026-02-04",
                "2 2026-03-02 955647.00 110538.00 CANCELLED");
        assertThat(bank.count("loan_instalment where status = 'CANCELLED'")).isEqualTo(11);
        assertThat(text("select l.status || ' ' || a.status || ' ' || a.ledger_balance from loan l join account a using (account_no)"
                + " where account_no = ?", LOAN)).isEqualTo("PAID_OFF CLOSED 0.00");
        assertRefused(settle(Operation.LOAN_PAYOFF, TELLER, LOAN, GIRO), ErrorCode.LOAN_NOT_ACTIVE);
        assertRefused(settle(Operation.LOAN_REPAY, TELLER, LOAN, GIRO), ErrorCode.LOAN_NOT_ACTIVE);
        bank.assertReconciled();
    }

    @Test
    void aPayoffAboveTheTellersAuthorityWaitsForASecondPerson() {
        CommandResult granted = bank.approve("BRMGR31", originate("LOANOFC31", "0030000001", "LN-ANN", "50000001.00", 12, "003410000001"));
        String loan = granted.result().required("accountNo").stringValue();
        CommandResult payoff = bank.approve("HEADTLR31", settle(Operation.LOAN_PAYOFF, "TELLER31", loan, "003410000001"));
        assertPosted(payoff);
        assertThat(lines(payoff.reference())).containsExactly("003 2020 D 50000001.00", "003 1200 C 50000001.00");
    }

    @Test
    void simultaneousRepaymentsPayAnInstalmentOnce() throws Exception {
        openTheDayAfterAMissedInstalment();
        List<CommandResult> results = Together.run(10, number -> settle(Operation.LOAN_REPAY, TELLER, LOAN, GIRO));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(1);
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(9)
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.NO_INSTALMENT_DUE));
        assertThat(bank.ledger(GIRO)).isEqualTo("28233669.00");
        bank.assertReconciled();
    }

    /** Whoever comes first, the principal is paid back once. A repayment before the payoff only makes the payoff smaller. */
    @Test
    void repaymentAndPayoffNeverPayTheSamePrincipalTwice() throws Exception {
        openTheDayAfterAMissedInstalment();
        List<CommandResult> results = Together.run(8,
                number -> settle(number % 2 == 0 ? Operation.LOAN_PAYOFF : Operation.LOAN_REPAY, TELLER, LOAN, GIRO));
        assertThat(results.stream().filter(result -> result.error() != null)).allSatisfy(result ->
                assertThat(result.error().code()).isIn(ErrorCode.LOAN_NOT_ACTIVE, ErrorCode.NO_INSTALMENT_DUE));
        assertThat(bank.count("journal where txn_code = 'LNO'")).isEqualTo(1);
        assertThat(bank.ledger(GIRO)).isEqualTo("17172586.00");
        assertThat(bank.ledger(LOAN)).isEqualTo("0.00");
        bank.assertReconciled();
    }

    @Test
    void aLoanStartsOnlyWithAnActiveCustomerAlsoAtTheApproval() {
        CommandResult request = originate(OFFICER, "0010000003", "LN-ANN", "6000000.00", 3, "001400000003");
        jdbc.sql("update customer set status = 'INACTIVE' where cif_no = '0010000003'").update();
        assertRefused(bank.approve(MANAGER, request), ErrorCode.CUSTOMER_INACTIVE);
        assertThat(text("select status from approval")).isEqualTo("PENDING");
    }
}
