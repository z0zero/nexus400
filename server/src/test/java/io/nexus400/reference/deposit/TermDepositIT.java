package io.nexus400.reference.deposit;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Placing, breaking and instructing term deposits. */
@SandboxTest
class TermDepositIT {

    private static final String SAVINGS = "001400000001";
    private static final String GIRO = "001410000001";
    private static final String DEPOSIT = "001500000001";
    private static final String MANAGER = "BRMGR01";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult place(String user, String from, String product, String amount) {
        return bank.execute(user, Operation.TD_OPEN,
                Map.of("fromAccountNo", from, "productCode", product, "amount", amount, "instruction", "PAYOUT"));
    }

    private CommandResult requestBreak(String user, String accountNo) {
        return bank.execute(user, Operation.TD_BREAK, Map.of("accountNo", accountNo, "reason", "Customer request"));
    }

    private CommandResult instruct(String user, String accountNo, String instruction) {
        return bank.execute(user, Operation.TD_INSTRUCTION, Map.of("accountNo", accountNo, "instruction", instruction));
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

    @Test
    void aPlacementOpensAnAccountWithTheTermsOfTheDay() {
        CommandResult placed = place(TELLER, SAVINGS, "TD-03M", "8000000.00");
        assertPosted(placed);
        assertThat(lines(placed.reference())).containsExactly("001 2010 D 8000000.00", "001 2030 C 8000000.00");

        String accountNo = placed.result().required("accountNo").stringValue();
        assertThat(accountNo).isEqualTo("001500000002");
        assertThat(text("""
                select concat_ws(' ', cif_no, branch_code, product_code, linked_account_no, principal, rate, term_months, start_date,
                                 maturity_date, instruction, td_status, accrued_posted, rollover_count)
                from v_term_deposit where account_no = ?
                """, accountNo)).isEqualTo("0010000001 001 TD-03M 001400000001 8000000.00 3.500000 3 2026-01-30 2026-04-30 PAYOUT ACTIVE 0.00 0");
        assertThat(bank.ledger(SAVINGS)).isEqualTo("4500000.00");
        assertThat(bank.ledger(accountNo)).isEqualTo("8000000.00");
        bank.assertReconciled();
    }

    /** Every case also violates a later rule, so the answer shows which rule is looked at first. */
    @ParameterizedTest
    @CsvSource({
        "001400009999, SAV-REG, 1.50, ACCOUNT_NOT_FOUND",
        "001500000001, SAV-REG, 1.50, PRODUCT_NOT_ELIGIBLE",
        "001400000007, SAV-REG, 1.50, ACCOUNT_RESTRICTED",
        "001400000006, SAV-REG, 1.50, ACCOUNT_DORMANT",
        "001420000001, SAV-REG, 1.50, PRODUCT_NOT_ELIGIBLE",
        "001420000001, TD-99M, 1.50, PRODUCT_NOT_ELIGIBLE",
        "001420000001, TD-01M, 1.50, CURRENCY_MISMATCH",
        "001400000005, TD-01M, 1.50, AMOUNT_SCALE",
        "001400000005, TD-01M, 7999999.00, AMOUNT_INVALID",
        "001400000005, TD-01M, 8000000.00, INSUFFICIENT_FUNDS"
    })
    void aPlacementIsRefusedInTheOrderOfTheContract(String from, String product, String amount, ErrorCode expected) {
        assertRefused(place(TELLER, from, product, amount), expected);
        assertThat(bank.count("term_deposit")).isEqualTo(1);
    }

    @Test
    void aPlacementAboveTheTellersAuthorityWaitsAndIsCheckedAgain() {
        CommandResult large = place("TELLER31", "003410000001", "TD-12M", "50000001.00");
        assertThat(bank.count("term_deposit")).isEqualTo(1);
        CommandResult approved = bank.approve("HEADTLR31", large);
        assertPosted(approved);
        assertThat(text("select maturity_date from term_deposit where account_no = ?",
                approved.result().required("accountNo").stringValue())).isEqualTo("2027-01-30");

        CommandResult second = place("TELLER31", "003410000001", "TD-12M", "200000000.00");
        jdbc.sql("update account set restriction = 'DEBIT' where account_no = '003410000001'").update();
        assertRefused(bank.approve("HEADTLR31", second), ErrorCode.ACCOUNT_RESTRICTED);
    }

    @Test
    void breakingADepositReturnsThePrincipalAndForfeitsTheInterest() {
        CommandResult broken = bank.approve(HEAD_TELLER, requestBreak(TELLER, DEPOSIT));
        assertPosted(broken);
        assertThat(lines(broken.reference())).containsExactly("001 2100 D 24932.00", "001 5020 C 24932.00", "001 2030 D 10000000.00",
                "001 2010 C 10000000.00");
        assertThat(bank.ledger(SAVINGS)).isEqualTo("22500000.00");
        assertThat(text("select status || ' ' || ledger_balance || ' ' || accrued_interest || ' ' || accrued_posted || ' ' || closed_on"
                + " from account where account_no = ?", DEPOSIT)).isEqualTo("CLOSED 0.00 0.000000 0.00 2026-01-30");
        assertThat(text("select status from term_deposit where account_no = ?", DEPOSIT)).isEqualTo("BROKEN");
        bank.assertReconciled();
    }

    /** The bank returns the money whatever happened to the linked account since. */
    @Test
    void breakingADepositDoesNotDependOnTheStateOfTheLinkedAccount() {
        jdbc.sql("update account set status = 'DORMANT', restriction = 'ALL' where account_no = ?").param(SAVINGS).update();
        assertPosted(bank.approve(HEAD_TELLER, requestBreak(TELLER, DEPOSIT)));
        assertThat(bank.ledger(SAVINGS)).isEqualTo("22500000.00");
    }

    @Test
    void servicesOnADepositCheckExistenceThenBranchThenState() {
        for (Operation operation : List.of(Operation.TD_BREAK, Operation.TD_INSTRUCTION)) {
            Map<String, String> rest = operation == Operation.TD_BREAK ? Map.of("reason", "Test") : Map.of("instruction", "PAYOUT");
            assertRefused(onDeposit("TELLER21", operation, "001500009999", rest), ErrorCode.ACCOUNT_NOT_FOUND);
            assertRefused(onDeposit("TELLER21", operation, DEPOSIT, rest), ErrorCode.BRANCH_SCOPE);
            assertRefused(onDeposit("TELLER21", operation, SAVINGS, rest), ErrorCode.BRANCH_SCOPE);
            assertRefused(onDeposit(TELLER, operation, SAVINGS, rest), ErrorCode.TD_NOT_ACTIVE);
        }
        assertPosted(bank.approve(HEAD_TELLER, requestBreak(TELLER, DEPOSIT)));
        assertRefused(requestBreak(TELLER, DEPOSIT), ErrorCode.TD_NOT_ACTIVE);
        assertRefused(instruct(TELLER, DEPOSIT, "PAYOUT"), ErrorCode.TD_NOT_ACTIVE);
    }

    private CommandResult onDeposit(String user, Operation operation, String accountNo, Map<String, String> rest) {
        return bank.execute(user, operation, rest.containsKey("reason")
                ? Map.of("accountNo", accountNo, "reason", rest.get("reason"))
                : Map.of("accountNo", accountNo, "instruction", rest.get("instruction")));
    }

    @Test
    void anInstructionReplacesTheOneOfTheRunningCycle() {
        CommandResult changed = instruct("CSR01", DEPOSIT, "ROLLOVER_ALL");
        assertCompleted(changed);
        assertThat(changed.result().required("accountNo").stringValue()).isEqualTo(DEPOSIT);
        assertThat(text("select instruction from term_deposit where account_no = ?", DEPOSIT)).isEqualTo("ROLLOVER_ALL");
        assertThat(bank.count("journal where txn_code like 'TD%'")).isZero();
    }

    /** The balance would cover three placements. Only the money outside the hold may be placed, which is enough for two. */
    @Test
    void simultaneousPlacementsShareTheAvailableBalance() throws Exception {
        assertCompleted(bank.execute("CSR01", Operation.HOLD_PLACE, Map.of("accountNo", GIRO, "amount", "1000000.00", "reason", "Dispute")));
        List<CommandResult> results = Together.run(12, number -> place(TELLER, GIRO, "TD-01M", "9500000.00"));

        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(2);
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(10)
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.INSUFFICIENT_FUNDS));
        assertThat(bank.ledger(GIRO)).isEqualTo("10300000.00");
        assertThat(bank.count("term_deposit")).isEqualTo(3);
        bank.assertReconciled();
    }

    @Test
    void twoApprovedRequestsBreakADepositOnce() throws Exception {
        List<CommandResult> requests = List.of(requestBreak(TELLER, DEPOSIT), requestBreak("TELLER02", DEPOSIT));
        List<CommandResult> results = Together.run(2, number -> bank.approve(number == 0 ? HEAD_TELLER : MANAGER, requests.get(number)));

        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(1);
        assertThat(results.stream().filter(result -> result.error() != null)).singleElement()
                .satisfies(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.TD_NOT_ACTIVE));
        assertThat(bank.ledger(SAVINGS)).isEqualTo("22500000.00");
        bank.assertReconciled();
    }
}
