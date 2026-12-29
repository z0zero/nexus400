package io.nexus400.api.account;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;

@SandboxTest
class AccountApiIT {

    private static final String ACCOUNTS = "/api/v1/accounts";
    private static final String STATEMENT = "/api/v1/accounts/{accountNo}/statement";
    private static final String HOLDS = "/api/v1/accounts/{accountNo}/holds";
    private static final String SAVINGS = "001400000001";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private List<String> found(String parameter, String value) {
        return Items.of(api.get(TELLER, ACCOUNTS, request -> request.param(parameter, value)).expect(200), "accountNo");
    }

    @Test
    void accountsAreFoundByNumberCustomerBranchProductAndStatus() {
        assertThat(found("query", "00142")).containsExactly("001420000001", "001420000002", "001420000003");
        assertThat(found("query", "0010000002")).containsExactly("001400000002", "001420000002", "001700000001");
        assertThat(found("query", "bahari")).containsExactly("003410000001");
        assertThat(found("query", "_")).as("no wildcards").isEmpty();
        assertThat(found("branch", "003")).containsExactly("003400000001", "003410000001");
        assertThat(found("product", "TD-01M")).containsExactly("001500000001");
        assertThat(found("status", "DORMANT")).containsExactly("001400000006");
        assertThat(Items.of(api.get(TELLER, ACCOUNTS, request -> request.param("branch", "001").param("product", "SAV-REG")
                .param("status", "ACTIVE").param("query", "sari")).expect(200), "accountNo")).containsExactly("001400000005");
    }

    @ParameterizedTest
    @CsvSource({"branch, 01", "product, sav-reg", "status, OPEN", "page, -1", "query, '\u0007'"})
    void aBadSearchParameterIsNamed(String name, String value) {
        assertThat(api.get(TELLER, ACCOUNTS, request -> request.param(name, value)).expectError(400, "VALIDATION_FAILED").text("/error/field"))
                .isEqualTo(name);
    }

    /** 13150000 - 700000 + 300000 - 250000 = 12500000, all but the opening balance on 2026-01-30. */
    @Test
    void aStatementRunsFromTheBalanceBeforeToTheBalanceAfter() {
        Api.Answer day = api.get(TELLER, STATEMENT, request -> request.param("from", "2026-01-30"), SAVINGS).expect(200);
        assertThat(day.text("/opening")).isEqualTo("13150000.00");
        assertThat(day.text("/closing")).isEqualTo("12500000.00");
        assertThat(Items.of(day, "lines", "reference")).containsExactly("NX40014", "NX40015", "NX40018");
        assertThat(Items.of(day, "lines", "balanceAfter")).containsExactly("12450000.00", "12750000.00", "12500000.00");
        assertThat(day.body().required("totals").toString())
                .isEqualTo("{\"debitAmount\":\"950000.00\",\"creditAmount\":\"300000.00\",\"debitCount\":2,\"creditCount\":1}");

        Api.Answer month = api.get(TELLER, STATEMENT, SAVINGS).expect(200);
        assertThat(month.text("/from")).isEqualTo("2026-01-01");
        assertThat(month.text("/to")).isEqualTo("2026-01-30");
        assertThat(month.text("/opening")).isEqualTo("0.00");
        assertThat(month.body().required("lines")).hasSize(4);
    }

    /** The seed holds a later day already, so the stored balances of its lines miss what is posted before them now. */
    @Test
    void aStatementFollowsTheBusinessDatesAndNotTheOrderOfPosting() {
        bank.startOn("2026-01-29");
        assertPosted(bank.transfer("001400000002", SAVINGS, "1000000.00"));
        Api.Answer day = api.get(TELLER, STATEMENT, request -> request.param("from", "2026-01-30").param("to", "2026-01-30"), SAVINGS)
                .expect(200);
        assertThat(day.text("/opening")).isEqualTo("14150000.00");
        assertThat(Items.of(day, "lines", "balanceAfter")).containsExactly("13450000.00", "13750000.00", "13500000.00");
        assertThat(day.text("/closing")).isEqualTo("13500000.00");
    }

    @Test
    void amountAndFeeOfOneJournalAreTwoLines() {
        CommandResult sent = bank.execute(TELLER, Operation.EXTERNAL_TRANSFER, Map.of("rail", "BIFAST", "fromAccountNo", SAVINGS,
                "toBank", "SYNBANK", "toAccountNo", "1234567", "beneficiaryName", "Synthetic Person", "amount", "100000.00"));
        assertPosted(sent);
        Api.Answer statement = api.get(TELLER, STATEMENT, SAVINGS).expect(200);
        assertThat(statement.text("/lines/4/reference")).isEqualTo(sent.reference());
        assertThat(statement.text("/lines/4/txnCode")).isEqualTo("EXO");
        assertThat(statement.text("/lines/4/channel")).isEqualTo("TELLER");
        assertThat(statement.text("/lines/4/balanceAfter")).isEqualTo("12400000.00");
        assertThat(statement.text("/lines/5/reference")).isEqualTo(sent.reference());
        assertThat(statement.text("/lines/5/amount")).isEqualTo("2500.00");
        assertThat(statement.text("/closing")).isEqualTo("12397500.00");
    }

    @Test
    void aPeriodWithoutLinesKeepsTheBalance() {
        Api.Answer before = api.get(TELLER, STATEMENT, request -> request.param("to", "2026-01-28"), SAVINGS).expect(200);
        assertThat(before.text("/closing")).isEqualTo("0.00");
        Api.Answer after = api.get(TELLER, STATEMENT, request -> request.param("from", "2026-02-01").param("to", "2026-02-28"), SAVINGS)
                .expect(200);
        assertThat(after.text("/opening")).isEqualTo("12500000.00");
        assertThat(after.text("/closing")).isEqualTo("12500000.00");
        assertThat(after.body().required("lines")).isEmpty();
        assertThat(api.get(TELLER, STATEMENT, "001700000001").expect(200).text("/closing")).as("a loan grows with debits")
                .isEqualTo("12000000.00");
    }

    @ParameterizedTest
    @CsvSource({"from, 2025-01-01", "from, 2026-01-31", "from, 1/30/26", "to, 30-01-2026"})
    void anImpossiblePeriodIsRefused(String name, String value) {
        assertThat(api.get(TELLER, STATEMENT, request -> request.param(name, value), SAVINGS).expectError(400, "VALIDATION_FAILED")
                .text("/error/field")).isEqualTo(name);
    }

    @Test
    void holdsAreListedNewestFirstWithTheirRelease() {
        List<String> placed = IntStream.rangeClosed(1, 11).mapToObj(number -> {
            CommandResult hold = bank.execute("CSR01", Operation.HOLD_PLACE,
                    Map.of("accountNo", SAVINGS, "amount", number + "000.00", "reason", "Card dispute"));
            assertCompleted(hold);
            return hold.result().required("holdId").stringValue();
        }).toList();
        assertCompleted(bank.approve(HEAD_TELLER, bank.execute("CSR01", Operation.HOLD_RELEASE, Map.of("holdId", placed.getFirst()))));

        Api.Answer holds = api.get(TELLER, HOLDS, SAVINGS).expect(200);
        assertThat(Items.of(holds, "holdId")).containsExactlyElementsOf(placed.reversed());
        assertThat(holds.text("/items/0/status")).isEqualTo("ACTIVE");
        assertThat(holds.text("/items/10/status")).isEqualTo("RELEASED");
        assertThat(holds.text("/items/10/releasedBy")).isEqualTo("CSR01");
        assertThat(api.get(TELLER, HOLDS, "001400000002").expect(200).body().required("total").intValue()).isZero();
    }

    @Test
    void partsOfAMissingAccountAreNotFound() {
        api.get(TELLER, STATEMENT, "001499999999").expectError(404, "ACCOUNT_NOT_FOUND");
        api.get(TELLER, HOLDS, "001499999999").expectError(404, "ACCOUNT_NOT_FOUND");
        api.get("OPER01", STATEMENT, SAVINGS).expectError(403, "FORBIDDEN");
    }
}
