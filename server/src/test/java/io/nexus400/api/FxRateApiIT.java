package io.nexus400.api;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Api.Answer;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;

/** The seed holds rates of three currencies for 2026-01-28, 29 and 30. A rate serves three days. */
@SandboxTest
class FxRateApiIT {

    private static final String RATES = "/api/v1/fx/rates";
    private static final String HISTORY = "/api/v1/fx/rates/history";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private static List<String> rows(Answer answer, String... fields) {
        return StreamSupport.stream(answer.expect(200).body().required("items").spliterator(), false)
                .map(item -> String.join(" ", List.of(fields).stream().map(field -> item.required(field).asString()).toList())).toList();
    }

    private Answer on(String date) {
        return api.get(Bank.TELLER, RATES, request -> request.param("date", date));
    }

    @Test
    void theLatestRateOfEachCurrencyTellsWhetherItIsUsable() {
        assertThat(rows(api.get(Bank.TELLER, RATES), "currency", "rateDate", "buy", "mid", "sell", "usable")).containsExactly(
                "EUR 2026-01-30 19450.000000 19625.000000 19800.000000 true",
                "SGD 2026-01-30 12950.000000 13050.000000 13150.000000 true",
                "USD 2026-01-30 16650.000000 16750.000000 16850.000000 true");
        assertThat(rows(on("2026-01-28"), "currency", "rateDate")).containsExactly("EUR 2026-01-28", "SGD 2026-01-28", "USD 2026-01-28");
        assertThat(rows(on("2026-02-02"), "rateDate", "usable")).containsOnly("2026-01-30 true");
        assertThat(rows(on("2026-02-03"), "rateDate", "usable")).hasSize(3).containsOnly("2026-01-30 false");
        assertThat(rows(on("2026-01-27"), "rateDate")).isEmpty();
        Answer second = api.get(Bank.TELLER, RATES, request -> request.param("page", "1").param("size", "2"));
        assertThat(rows(second, "currency")).containsExactly("USD");
        assertThat(second.body().required("total").asInt()).isEqualTo(3);
    }

    @Test
    void theHistoryStartsWithTheNewestDate() {
        assertThat(rows(api.get(Bank.TELLER, HISTORY), "rateDate", "currency")).containsExactly(
                "2026-01-30 EUR", "2026-01-30 SGD", "2026-01-30 USD", "2026-01-29 EUR", "2026-01-29 SGD", "2026-01-29 USD",
                "2026-01-28 EUR", "2026-01-28 SGD", "2026-01-28 USD");
        assertThat(rows(api.get(Bank.TELLER, HISTORY, request -> request.param("currency", "USD").param("from", "2026-01-28")
                .param("to", "2026-01-29")), "rateDate", "sell")).containsExactly("2026-01-29 16855.000000", "2026-01-28 16840.000000");
    }

    @ParameterizedTest
    @CsvSource({"currency, JPY, currency", "from, 2026-1-1, from", "size, 0, size"})
    void wrongParametersAreNamed(String name, String value, String field) {
        assertThat(api.get(Bank.TELLER, HISTORY, request -> request.param(name, value)).expectError(400, "VALIDATION_FAILED")
                .text("/error/field")).isEqualTo(field);
    }

    @Test
    void aRangeRunsForward() {
        assertThat(api.get(Bank.TELLER, HISTORY, request -> request.param("from", "2026-01-30").param("to", "2026-01-29"))
                .expectError(400, "VALIDATION_FAILED").text("/error/field")).isEqualTo("from");
    }
}
