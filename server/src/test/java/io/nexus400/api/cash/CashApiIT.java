package io.nexus400.api.cash;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Operation;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;

@SandboxTest
class CashApiIT {

    private static final String TILLS = "/api/v1/tills";
    private static final String BRANCH_CASH = "/api/v1/reports/branch-cash";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private void openTill(String user, String amount) {
        assertPosted(bank.execute(user, Operation.TILL_OPEN, Map.of("amount", amount)));
    }

    private static List<String> rows(Api.Answer report) {
        return report.body().required("rows").valueStream()
                .map(row -> String.join(" ", List.of("branch", "currency", "vault", "tellers", "total", "openTills").stream()
                        .map(field -> row.required(field).asString()).toList()))
                .toList();
    }

    @Test
    void supervisorsSeeEveryTillByBranchAndUser() {
        openTill("HEADTLR21", "20000000.00");
        openTill("TELLER02", "15000000.00");
        assertThat(Items.of(api.get(HEAD_TELLER, TILLS).expect(200), "userId")).containsExactly(TELLER, "TELLER02", "HEADTLR21");
        Api.Answer one = api.get("FINANCE01", TILLS, request -> request.param("user", "TELLER02").param("businessDate", "2026-01-30"))
                .expect(200);
        assertThat(Items.of(one, "userId")).containsExactly("TELLER02");
        assertThat(one.text("/items/0/openingAmount")).isEqualTo("15000000.00");
        assertThat(one.text("/items/0/userName")).isNotBlank().isNotEqualTo("TELLER02");
        assertThat(one.body().at("/items/0/countedAmount").isNull()).isTrue();
        assertThat(Items.of(api.get(HEAD_TELLER, TILLS, request -> request.param("businessDate", "2026-01-29")).expect(200), "userId"))
                .isEmpty();
    }

    @Test
    void aTellerSeesOnlyTheirOwnTills() {
        openTill("TELLER02", "15000000.00");
        assertThat(Items.of(api.get("TELLER02", TILLS).expect(200), "userId")).containsExactly("TELLER02");
        assertThat(Items.of(api.get("TELLER02", TILLS, request -> request.param("user", TELLER)).expect(200), "userId"))
                .containsExactly("TELLER02");
        api.get("CSR01", TILLS).expectError(403, "FORBIDDEN");
    }

    @Test
    void sessionsOfOneOwnerFollowEachOther() {
        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "99950000.00")));
        openTill(TELLER, "10000000.00");
        Api.Answer tills = api.get(TELLER, TILLS).expect(200);
        assertThat(Items.of(tills, "status")).containsExactly("CLOSED", "OPEN");
        assertThat(tills.text("/items/0/expectedAmount")).isEqualTo("100000000.00");
        assertThat(tills.text("/items/0/differenceAmount")).isEqualTo("-50000.00");
        assertThat(tills.text("/items/0/closedBy")).isEqualTo(TELLER);
    }

    /** Branch 001 received 2010000000 rupiah in total, of which 100000000 went into the open till. */
    @Test
    void vaultAndTillsAddUpPerBranchAndCurrency() {
        Api.Answer report = api.get(HEAD_TELLER, BRANCH_CASH).expect(200);
        assertThat(report.text("/businessDate")).isEqualTo("2026-01-30");
        assertThat(rows(report)).containsExactly(
                "001 EUR 300.00 0.00 300.00 0",
                "001 IDR 1910000000.00 100000000.00 2010000000.00 1",
                "001 SGD 500.00 0.00 500.00 0",
                "001 USD 1000.00 0.00 1000.00 0",
                "002 IDR 5000000000.00 0.00 5000000000.00 0",
                "002 USD 5000.00 0.00 5000.00 0",
                "003 IDR 1500000000.00 0.00 1500000000.00 0");
        assertThat(report.body().required("totals").toString()).isEqualTo("""
                [{"currency":"EUR","amount":"300.00"},{"currency":"IDR","amount":"8510000000.00"},\
                {"currency":"SGD","amount":"500.00"},{"currency":"USD","amount":"6000.00"}]""");
    }

    @Test
    void depositsMoveTellerCashAndClosedTillsGoBackToTheVault() {
        assertPosted(bank.execute(TELLER, Operation.CASH_DEPOSIT, Map.of("accountNo", "001400000001", "amount", "1000000.00")));
        assertThat(rows(api.get(HEAD_TELLER, BRANCH_CASH, request -> request.param("branch", "001")).expect(200)))
                .contains("001 IDR 1910000000.00 101000000.00 2011000000.00 1");
        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "101000000.00")));
        assertThat(rows(api.get(HEAD_TELLER, BRANCH_CASH, request -> request.param("branch", "001")).expect(200)))
                .contains("001 IDR 2011000000.00 0.00 2011000000.00 0");
    }

    @Test
    void anEarlierDateLeavesLaterMovementsOut() {
        Api.Answer before = api.get(HEAD_TELLER, BRANCH_CASH, request -> request.param("businessDate", "2026-01-29").param("branch", "001"))
                .expect(200);
        assertThat(rows(before)).contains("001 IDR 2010000000.00 0.00 2010000000.00 0").hasSize(4);
        Api.Answer none = api.get(HEAD_TELLER, BRANCH_CASH, request -> request.param("branch", "999")).expect(200);
        assertThat(rows(none)).isEmpty();
        assertThat(none.body().required("totals")).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"/api/v1/tills, user, teller01", "/api/v1/tills, businessDate, today", "/api/v1/reports/branch-cash, branch, 1",
        "/api/v1/reports/branch-cash, businessDate, 30.01.2026"})
    void aBadParameterIsNamed(String path, String name, String value) {
        assertThat(api.get(HEAD_TELLER, path, request -> request.param(name, value)).expectError(400, "VALIDATION_FAILED")
                .text("/error/field")).isEqualTo(name);
    }

    @Test
    void theReportIsForManagementAndControl() {
        api.get(TELLER, BRANCH_CASH).expectError(403, "FORBIDDEN");
    }
}
