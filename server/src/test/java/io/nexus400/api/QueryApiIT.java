package io.nexus400.api;

import static io.nexus400.support.Bank.TELLER;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;

@SandboxTest
class QueryApiIT {

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @Test
    void anAccountShowsItsBalances() {
        Api.Answer account = api.get(TELLER, "/api/v1/accounts/{accountNo}", "001400000001").expect(200);
        assertThat(account.text("/ledgerBalance")).isEqualTo("12500000.00");
        api.get(TELLER, "/api/v1/accounts/{accountNo}", "999999999999").expectError(404, "ACCOUNT_NOT_FOUND");
    }

    @Test
    void journalsArePagedNewestFirst() {
        Api.Answer page = api.get(TELLER, "/api/v1/journals", request -> request.param("size", "5").param("page", "1")).expect(200);
        assertThat(page.body().required("items")).hasSize(5);
        assertThat(page.body().at("/items/0/reference").stringValue()).isEqualTo("NX40013");
        assertThat(page.body().required("total").intValue()).isEqualTo(18);
    }

    @Test
    void journalsAreFoundByEveryCriterion() {
        String reference = bank.transfer("001400000001", "001400000002", "500000.00").reference();
        Api.Answer found = api.get(TELLER, "/api/v1/journals", request -> request.param("businessDate", "2026-01-30").param("branch", "001")
                .param("txnCode", "TRF").param("channel", "TELLER").param("status", "POSTED").param("maker", TELLER)
                .param("accountNo", "001400000002").param("reference", reference)).expect(200);
        assertThat(found.body().required("items")).hasSize(1);
        assertThat(api.get(TELLER, "/api/v1/journals", request -> request.param("reference", reference).param("status", "REVERSED"))
                .expect(200).body().required("items")).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"businessDate, yesterday", "businessDate, 1/30/26", "status, LOST", "branch, 1", "maker, '\u0000'",
        "txnCode, transfer", "reference, 40014", "size, 0", "size, 201", "page, -1", "page, one"})
    void aBadParameterIsNamed(String name, String value) {
        Api.Answer refused = api.get(TELLER, "/api/v1/journals", request -> request.param(name, value)).expectError(400, "VALIDATION_FAILED");
        assertThat(refused.text("/error/field")).isEqualTo(name);
    }

    @Test
    void aReversedJournalTellsItsStory() {
        String reference = bank.transfer("001400000001", "002400000001", "500000.00").reference();
        String approvalId = api.command(TELLER, "reversal", Bank.newKey(), Map.of("reference", reference, "reason", "Wrong account"))
                .expect(202).text("/approvalId");
        String reversal = api.command("HEADTLR01", "approve", Bank.newKey(), Map.of("approvalId", approvalId)).expect(200)
                .text("/reference");

        Api.Answer original = api.get(TELLER, "/api/v1/journals/{reference}", reference).expect(200);
        assertThat(original.text("/status")).isEqualTo("REVERSED");
        assertThat(original.body().required("lines")).hasSize(4);
        assertThat(original.body().required("events").valueStream().map(event -> event.required("type").stringValue()))
                .containsExactly("POSTED", "REVERSED");
        Api.Answer mirror = api.get(TELLER, "/api/v1/journals/{reference}", reversal).expect(200);
        assertThat(mirror.text("/reversalOf")).isEqualTo(reference);
        assertThat(mirror.body().required("events").valueStream().map(event -> event.required("type").stringValue()))
                .containsExactly("REQUESTED", "APPROVED", "POSTED");
        api.get(TELLER, "/api/v1/journals/{reference}", "NX999999").expectError(404, "JOURNAL_NOT_FOUND");
    }

    @Test
    void theSystemDescribesItself() {
        Api.Answer info = api.get(TELLER, "/api/v1/system/info").expect(200);
        assertThat(info.text("/executionMode")).isEqualTo("REFERENCE");
        assertThat(info.text("/database/product")).isEqualTo("PostgreSQL");
        assertThat(info.body().required("sandbox").booleanValue()).isTrue();
        Api.Answer day = api.get(TELLER, "/api/v1/system/business-day").expect(200);
        assertThat(day.text("/businessDate")).isEqualTo("2026-01-30");
        assertThat(day.body().required("isMonthEnd").booleanValue()).isTrue();
        assertThat(day.body().required("isYearEnd").booleanValue()).isFalse();
    }
}
