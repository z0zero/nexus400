package io.nexus400.api;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class TermDepositApiIT {

    private static final String DEPOSIT = "001500000001";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private String place(String user, String from, String product, String amount) {
        CommandResult placed = bank.execute(user, Operation.TD_OPEN,
                Map.of("fromAccountNo", from, "productCode", product, "amount", amount, "instruction", "PAYOUT"));
        assertPosted(placed);
        return placed.result().required("accountNo").stringValue();
    }

    @Test
    void depositsAreListedByMaturityAndThenByAccount() {
        String half = place(TELLER, "001410000001", "TD-06M", "8000000.00");
        String february = place(TELLER, "001410000001", "TD-01M", "8000000.00");
        String halfAgain = place(TELLER, "001410000001", "TD-06M", "8000000.00");
        Api.Answer all = api.get(TELLER, "/api/v1/term-deposits").expect(200);
        assertThat(all.body().required("items").valueStream().map(item -> item.required("accountNo").stringValue()))
                .containsExactly(DEPOSIT, february, half, halfAgain);
        Api.Answer page = api.get(TELLER, "/api/v1/term-deposits", request -> request.param("page", "1").param("size", "3")).expect(200);
        assertThat(page.body().required("total").intValue()).isEqualTo(4);
        assertThat(page.text("/items/0/accountNo")).isEqualTo(halfAgain);
    }

    /** The whole cycle earns 27602.74: 27603 before and 22082 after 20 % tax. */
    @Test
    void anActiveDepositShowsWhatItWillPay() {
        Api.Answer deposit = api.get(TELLER, "/api/v1/term-deposits/{accountNo}", DEPOSIT).expect(200);
        assertThat(deposit.text("/linkedAccountNo")).isEqualTo("001400000001");
        assertThat(deposit.text("/accruedInterest")).isEqualTo("24931.506849");
        assertThat(deposit.text("/accruedPosted")).isEqualTo("24932.00");
        assertThat(deposit.text("/projection/grossInterest")).isEqualTo("27603.00");
        assertThat(deposit.text("/projection/tax")).isEqualTo("5521.00");
        assertThat(deposit.text("/projection/netInterest")).isEqualTo("22082.00");
    }

    @Test
    void theProjectionUsesTheCurrentParameters() {
        jdbc.sql("update parameter set parameter_value = '10000000.00' where parameter_key = 'tax.interest.exemptUpTo'").update();
        Api.Answer deposit = api.get(TELLER, "/api/v1/term-deposits/{accountNo}", DEPOSIT).expect(200);
        assertThat(deposit.text("/projection/tax")).isEqualTo("0.00");
        assertThat(deposit.text("/projection/netInterest")).isEqualTo("27603.00");
    }

    @Test
    void aBrokenDepositHasNoProjection() {
        assertPosted(bank.approve(HEAD_TELLER,
                bank.execute(TELLER, Operation.TD_BREAK, Map.of("accountNo", DEPOSIT, "reason", "Customer request"))));
        Api.Answer deposit = api.get(TELLER, "/api/v1/term-deposits/{accountNo}", DEPOSIT).expect(200);
        assertThat(deposit.text("/status")).isEqualTo("BROKEN");
        assertThat(deposit.body().required("projection").isNull()).isTrue();
        assertThat(api.get(HEAD_TELLER, "/api/v1/reports/deposit-maturity").expect(200).body().required("totalCount").intValue()).isZero();
    }

    @Test
    void anAccountOfAnotherKindIsNotADeposit() {
        api.get(TELLER, "/api/v1/term-deposits/{accountNo}", "001400000001").expectError(404, "ACCOUNT_NOT_FOUND");
        api.get(TELLER, "/api/v1/term-deposits/{accountNo}", "x").expectError(404, "ACCOUNT_NOT_FOUND");
    }

    @Test
    void theMaturityReportCoversTheBankOrOneBranch() {
        place("TELLER31", "003410000001", "TD-03M", "50000000.00");
        Api.Answer bankWide = api.get(HEAD_TELLER, "/api/v1/reports/deposit-maturity").expect(200);
        assertThat(bankWide.body().required("branch").isNull()).isTrue();
        assertThat(bankWide.text("/businessDate")).isEqualTo("2026-01-30");
        assertThat(bankWide.text("/buckets/0/principal")).isEqualTo("10000000.00");
        assertThat(bankWide.text("/buckets/0/accruedPosted")).isEqualTo("24932.00");
        assertThat(bankWide.text("/buckets/2/principal")).isEqualTo("50000000.00");
        assertThat(bankWide.text("/totalPrincipal")).isEqualTo("60000000.00");

        Api.Answer branch = api.get(HEAD_TELLER, "/api/v1/reports/deposit-maturity", request -> request.param("branch", "003")).expect(200);
        assertThat(branch.text("/branch")).isEqualTo("003");
        assertThat(branch.body().required("totalCount").intValue()).isEqualTo(1);
        assertThat(branch.text("/totalPrincipal")).isEqualTo("50000000.00");
        assertThat(api.get(HEAD_TELLER, "/api/v1/reports/deposit-maturity", request -> request.param("branch", "0031"))
                .expectError(400, "VALIDATION_FAILED").text("/error/field")).isEqualTo("branch");
        api.get(TELLER, "/api/v1/reports/deposit-maturity").expectError(403, "FORBIDDEN");
    }
}
