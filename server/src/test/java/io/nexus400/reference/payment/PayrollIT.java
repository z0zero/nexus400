package io.nexus400.reference.payment;

import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** One debit, many credits, all or nothing. */
@SandboxTest
class PayrollIT {

    private static final String EMPLOYER = "001410000001";
    private static final String LARGE_EMPLOYER = "003410000001";
    private static final String MAKER = "BACKOFC01";
    private static final String CHECKER = "BACKOFC02";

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

    private static Map<String, String> line(String accountNo, String amount) {
        return Map.of("accountNo", accountNo, "amount", amount);
    }

    private CommandResult request(String employer, List<Map<String, String>> lines) {
        return bank.execute(MAKER, Operation.PAYROLL_BATCH, Map.of("fromAccountNo", employer, "batchName", "January", "lines", lines));
    }

    @Test
    void anEmployeeMayHaveSeveralLinesAndEveryLineCostsAFee() {
        CommandResult paid = bank.approve(CHECKER, request(EMPLOYER,
                List.of(line("001400000001", "2000000"), line("002400000001", "500000"), line("001400000001", "300000"))));
        assertPosted(paid);
        assertThat(jdbc.sql("""
                        select l.dr_cr || ' ' || l.branch_code || ' ' || coalesce(l.account_no, l.gl_code) || ' ' || l.amount
                        from journal_line l join journal j on j.journal_no = l.journal_no
                        where j.reference = ? order by l.line_no
                        """).param(paid.reference()).query(String.class).list())
                .containsExactly("D 001 001410000001 2800000.00", "C 001 001400000001 2000000.00", "C 002 002400000001 500000.00",
                        "C 001 001400000001 300000.00", "D 001 001410000001 3000.00", "C 001 4010 3000.00", "C 001 1900 500000.00",
                        "D 002 1900 500000.00");
        assertThat(jdbc.sql("select narrative || ' ' || maker || ' ' || checker || ' ' || origin_branch from journal where reference = ?")
                .param(paid.reference()).query(String.class).single()).isEqualTo("January BACKOFC01 BACKOFC02 001");
        assertThat(bank.ledger("001400000001")).isEqualTo("14800000.00");
        assertThat(bank.ledger(EMPLOYER)).isEqualTo("26497000.00");
        bank.assertReconciled();
    }

    @Test
    void fiveHundredLinesAreTheLongestBatch() {
        List<Map<String, String>> lines = new ArrayList<>(Collections.nCopies(250, line("001400000001", "1000")));
        lines.addAll(Collections.nCopies(250, line("001400000002", "2000")));
        assertPosted(bank.approve(CHECKER, request(EMPLOYER, lines)));
        assertThat(bank.ledger("001400000001")).isEqualTo("12750000.00");
        assertThat(bank.ledger("001400000002")).isEqualTo("8300000.00");
        assertThat(bank.ledger(EMPLOYER)).isEqualTo("28050000.00");

        lines.add(line("001400000003", "1000"));
        assertRefused(request(EMPLOYER, lines), ErrorCode.VALIDATION_FAILED);
        assertRefused(request(EMPLOYER, List.of()), ErrorCode.VALIDATION_FAILED);
    }

    /** The first line is broken as given, the second one always names an unknown account. */
    @ParameterizedTest
    @CsvSource({
        "001400009999, 0.50, ACCOUNT_NOT_FOUND, lines[0].accountNo",
        "001410000001, 0.50, SAME_ACCOUNT, lines[0].accountNo",
        "001500000001, 0.50, PRODUCT_NOT_ELIGIBLE, lines[0].accountNo",
        "001400000006, 0.50, ACCOUNT_DORMANT, lines[0].accountNo",
        "001420000001, 0.005, CURRENCY_MISMATCH, lines[0].accountNo",
        "001400000001, 0.50, AMOUNT_SCALE, lines[0].amount",
        "001400000001, 29300000, ACCOUNT_NOT_FOUND, lines[1].accountNo"
    })
    void theFirstFailingLineIsNamed(String accountNo, String amount, ErrorCode expected, String field) {
        CommandResult refused = request(EMPLOYER, List.of(line(accountNo, amount), line("001400009999", "1000")));
        assertRefused(refused, expected);
        assertThat(refused.error().field()).isEqualTo(field);
        assertThat(bank.count("approval")).isZero();
    }

    @ParameterizedTest
    @CsvSource({"001400009999, ACCOUNT_NOT_FOUND", "001400000007, ACCOUNT_RESTRICTED", "001400000006, ACCOUNT_DORMANT"})
    void theEmployerIsCheckedBeforeTheLines(String employer, ErrorCode expected) {
        CommandResult refused = request(employer, List.of(line("001400008888", "0.50")));
        assertRefused(refused, expected);
        assertThat(refused.error().field()).isEqualTo("fromAccountNo");
    }

    /** 29300000 pays 29299000 with the fee of one line. */
    @ParameterizedTest
    @CsvSource({"29299000, true", "29299001, false"})
    void theFeesAreCovered(String amount, boolean accepted) {
        CommandResult result = request(EMPLOYER, List.of(line("001400000001", amount)));
        if (accepted) {
            assertPosted(bank.approve(CHECKER, result));
            assertThat(bank.ledger(EMPLOYER)).isEqualTo("0.00");
        } else {
            assertRefused(result, ErrorCode.INSUFFICIENT_FUNDS);
        }
    }

    @Test
    void theCheckerNeedsAuthorityForTheTotalWithoutFees() {
        assertPosted(bank.approve(CHECKER, request(LARGE_EMPLOYER,
                List.of(line("001400000001", "200000000"), line("001400000002", "50000000")))));
        CommandResult above = request(LARGE_EMPLOYER, List.of(line("001400000001", "200000000"), line("001400000002", "50000001")));
        assertRefused(bank.approve(CHECKER, above), ErrorCode.AUTHORITY_INSUFFICIENT);
        assertPosted(bank.approve("BRMGR31", above));
        bank.assertReconciled();
    }

    @Test
    void anEmployeeWhoCannotBePaidAnyMoreStopsTheApprovalAndLeavesTheRequest() {
        CommandResult request = request(EMPLOYER, List.of(line("001400000001", "1000000"), line("001400000002", "1000000")));
        jdbc.sql("update account set restriction = 'CREDIT' where account_no = '001400000002'").update();
        CommandResult refused = bank.approve(CHECKER, request);
        assertRefused(refused, ErrorCode.ACCOUNT_RESTRICTED);
        assertThat(refused.error().field()).isEqualTo("lines[1].accountNo");
        assertThat(bank.ledger("001400000001")).isEqualTo("12500000.00");

        jdbc.sql("update account set restriction = 'NONE' where account_no = '001400000002'").update();
        assertPosted(bank.approve(CHECKER, request));
        bank.assertReconciled();
    }

    @ParameterizedTest
    @ValueSource(strings = {"AFTER_DEBIT", "BEFORE_COMMIT"})
    void anInterruptedPayrollPaysNobodyAndCanBeApprovedAgain(FaultPoint point) {
        CommandResult request = request(EMPLOYER, List.of(line("001400000001", "1000000"), line("001400000002", "1000000")));
        long journals = bank.count("journal");
        String key = Bank.newKey();
        sandbox.arm(point, 1);
        assertRefused(bank.execute(CHECKER, Operation.APPROVE, key, Map.of("approvalId", request.approvalId())), ErrorCode.FAULT_INJECTED);
        assertThat(bank.count("journal")).isEqualTo(journals);
        assertThat(bank.ledger(EMPLOYER)).isEqualTo("29300000.00");
        assertThat(bank.ledger("001400000001")).isEqualTo("12500000.00");

        for (int attempt = 0; attempt < 2; attempt++) {
            assertPosted(bank.execute(CHECKER, Operation.APPROVE, key, Map.of("approvalId", request.approvalId())));
        }
        assertThat(bank.count("journal")).isEqualTo(journals + 1);
        assertThat(bank.ledger(EMPLOYER)).isEqualTo("27298000.00");
        bank.assertReconciled();
    }

    /** Eight batches of 5000000 and a fee of 1000 each meet a balance of 29300000, which is enough for five. */
    @Test
    void simultaneousBatchesCannotSpendTheSameMoney() throws Exception {
        List<CommandResult> requests = Stream.generate(() -> request(EMPLOYER, List.of(line("001400000001", "5000000")))).limit(8).toList();
        List<CommandResult> results = Together.run(8, number -> bank.approve(CHECKER, requests.get(number)));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(5);
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(3)
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.INSUFFICIENT_FUNDS));
        assertThat(bank.ledger(EMPLOYER)).isEqualTo("4295000.00");
        bank.assertReconciled();
    }
}
