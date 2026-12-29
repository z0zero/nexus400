package io.nexus400.api.overview;

import static io.nexus400.support.Bank.OPERATOR;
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
import tools.jackson.databind.JsonNode;

@SandboxTest
class OverviewApiIT {

    private static final String OVERVIEW = "/api/v1/overview";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private Api.Answer bankWide() {
        return api.get(TELLER, OVERVIEW).expect(200);
    }

    private Api.Answer branch(String code) {
        return api.get(TELLER, OVERVIEW, request -> request.param("branch", code)).expect(200);
    }

    /** One line per currency: accounts, opening, credits, debits, balance. */
    private static List<String> deposits(Api.Answer overview) {
        return overview.body().required("depositsByCurrency").valueStream()
                .map(row -> String.join(" ", List.of("currency", "accountCount", "opening", "creditTotal", "debitTotal", "ledgerBalance")
                        .stream().map(field -> row.required(field).asString()).toList()))
                .toList();
    }

    private static String volume(JsonNode volume) {
        return volume.required("journalCount").intValue() + volume.required("values").valueStream()
                .map(value -> " " + value.required("currency").stringValue() + " " + value.required("amount").stringValue())
                .reduce("", String::concat);
    }

    /** The six transfers of the day stay inside branch 001: 2500000 + 700000 + 300000 + 450000 + 1000000 + 250000 = 5200000. */
    @Test
    void theSeededBankIsSummedUp() {
        Api.Answer overview = bankWide();
        assertThat(overview.text("/businessDate")).isEqualTo("2026-01-30");
        assertThat(overview.body().required("branch").isNull()).isTrue();
        assertThat(deposits(overview)).containsExactly(
                "IDR 12 946850000.00 5200000.00 5200000.00 946850000.00",
                "EUR 1 300.00 0.00 0.00 300.00",
                "SGD 1 500.00 0.00 0.00 500.00",
                "USD 2 6000.00 0.00 0.00 6000.00");
        assertThat(overview.text("/loansOutstandingIdr")).isEqualTo("12000000.00");
        assertThat(volume(overview.body().required("today"))).isEqualTo("7 IDR 105200000.00");
        assertThat(volume(overview.body().at("/today/byChannel/0"))).isEqualTo("7 IDR 105200000.00");
        assertThat(Items.of(overview, "lastJournals", "reference")).containsExactly("NX40018", "NX40017", "NX40016", "NX40015", "NX40014");
        assertThat(overview.body().required("pendingApprovals").intValue()).isZero();
        assertThat(overview.body().required("openExceptions").intValue()).isZero();
    }

    @Test
    void theDayIsSplitByCodeAndTheHistoryByDate() {
        JsonNode body = bankWide().body();
        assertThat(body.at("/today/byTxnCode").valueStream().map(part -> part.required("txnCode").stringValue() + " " + volume(part)))
                .containsExactly("TIL 1 IDR 100000000.00", "TRF 6 IDR 5200000.00");
        assertThat(body.required("dailyVolume").valueStream().map(day -> day.required("businessDate").stringValue() + " " + volume(day)))
                .containsExactly("2026-01-29 11 IDR 101522024932.00 EUR 300.00 SGD 500.00 USD 6000.00", "2026-01-30 7 IDR 105200000.00");
        Api.Answer last = api.get(TELLER, OVERVIEW, request -> request.param("days", "1")).expect(200);
        assertThat(Items.of(last, "dailyVolume", "businessDate")).containsExactly("2026-01-30");
    }

    /** The journal belongs to the branch where it was entered, the money to the branches of the accounts. */
    @Test
    void aTransferBetweenBranchesCountsWhereItHappened() {
        String reference = bank.transfer("001400000001", "002400000001", "500000.00").reference();
        Api.Answer sender = branch("001");
        assertThat(deposits(sender)).contains("IDR 8 71200000.00 5200000.00 5700000.00 70700000.00");
        assertThat(volume(sender.body().required("today"))).isEqualTo("8 IDR 105700000.00");
        assertThat(Items.of(sender, "lastJournals", "reference").getFirst()).isEqualTo(reference);

        Api.Answer receiver = branch("002");
        assertThat(receiver.text("/branch")).isEqualTo("002");
        assertThat(deposits(receiver)).containsExactly("IDR 2 19250000.00 500000.00 0.00 19750000.00", "USD 1 5000.00 0.00 0.00 5000.00");
        assertThat(volume(receiver.body().required("today"))).isEqualTo("0");
        assertThat(receiver.text("/loansOutstandingIdr")).isEqualTo("0.00");
        assertThat(Items.of(receiver, "dailyVolume", "businessDate")).containsExactly("2026-01-29");
        assertThat(Items.of(receiver, "lastJournals", "originBranch")).containsExactly("002", "002");
    }

    @Test
    void openWorkIsCountedForItsBranch() {
        bank.execute(TELLER, Operation.REVERSAL, Map.of("reference", "NX40018", "reason", "Wrong account"));
        bank.execute("ADMIN01", Operation.PARAMETER_UPDATE, Map.of("key", "risk.velocity.count", "value", "5", "reason", "Policy review"));
        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "99950000.00")));

        assertThat(List.of(bankWide(), branch("001"), branch("000"))).extracting(overview ->
                overview.body().required("pendingApprovals").intValue() + " " + overview.body().required("openExceptions").intValue())
                .containsExactly("2 1", "1 1", "1 0");
    }

    @Test
    void aClosedAccountLeavesTheCountButNotTheMovements() {
        assertPosted(bank.approve("BRMGR31", bank.execute("CSR31", Operation.ACCOUNT_CLOSE,
                Map.of("accountNo", "003400000001", "payoutAccountNo", "003410000001", "reason", "Customer request"))));
        assertThat(deposits(branch("003"))).containsExactly("IDR 1 856400000.00 6400000.00 6400000.00 856400000.00");
    }

    @ParameterizedTest
    @CsvSource({"branch, 01", "days, 0", "days, 61", "days, ten"})
    void aBadParameterIsNamed(String name, String value) {
        assertThat(api.get(TELLER, OVERVIEW, request -> request.param(name, value)).expectError(400, "VALIDATION_FAILED").text("/error/field"))
                .isEqualTo(name);
    }

    @Test
    void anUnknownBranchIsAMistakeAndTheOperatorHasNoAccess() {
        assertThat(api.get(TELLER, OVERVIEW, request -> request.param("branch", "999")).expectError(400, "VALIDATION_FAILED")
                .text("/error/field")).isEqualTo("branch");
        api.get(OPERATOR, OVERVIEW).expectError(403, "FORBIDDEN");
    }
}
