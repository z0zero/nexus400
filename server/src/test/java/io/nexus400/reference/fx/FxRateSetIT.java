package io.nexus400.reference.fx;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.time.LocalDate;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class FxRateSetIT {

    @Autowired
    private Bank bank;
    @Autowired
    private FxRateStore rates;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult set(String currency, String date, String buy, String mid, String sell) {
        return bank.execute("FINANCE01", Operation.FX_RATE_SET,
                Map.of("currency", currency, "rateDate", date, "buy", buy, "mid", mid, "sell", sell));
    }

    @Test
    void aRateAppliesOnlyAfterItsApprovalAndReplacesTheOneOfThatDate() {
        long stored = bank.count("fx_rate");
        CommandResult request = set("USD", "2026-01-30", "16700.5", "16825", "16950.25");
        assertThat(rates.latest("USD", LocalDate.of(2026, 1, 30)).orElseThrow().buy()).isEqualTo("16650.000000");
        assertThat(jdbc.sql("select origin_branch || ' ' || request_summary from v_approval where approval_id = ? and amount is null")
                .param(request.approvalId()).query(String.class).single())
                .isEqualTo("000 Rates USD of 2026-01-30: buy 16700.5, mid 16825, sell 16950.25");

        CommandResult approved = bank.approve("FINANCE02", request);
        assertCompleted(approved);
        assertThat(approved.reference()).isNull();
        FxRate rate = rates.latest("USD", LocalDate.of(2026, 1, 30)).orElseThrow();
        assertThat(rate.buy()).isEqualTo("16700.500000");
        assertThat(rate.mid()).isEqualTo("16825.000000");
        assertThat(rate.sell()).isEqualTo("16950.250000");
        assertThat(bank.count("fx_rate")).isEqualTo(stored);
        assertThat(bank.execute(TELLER, Operation.FX_DEAL, Map.of("fromAccountNo", "001420000001", "toAccountNo", "001400000001",
                "foreignAmount", "2.00")).result().required("idrAmount").stringValue()).isEqualTo("33401.00");
    }

    @Test
    void anEarlierDateIsKeptBesideTheLatestOne() {
        bank.approve("FINANCE02", set("EUR", "2026-01-27", "1", "1", "1"));
        assertThat(rates.latest("EUR", LocalDate.of(2026, 1, 27)).orElseThrow().sell()).isEqualTo("1.000000");
        assertThat(rates.latest("EUR", LocalDate.of(2026, 1, 30)).orElseThrow().sell()).isEqualTo("19800.000000");
    }

    /** The contract allows any number of leading zeros, but the summary of the request has a limited length. */
    @Test
    void leadingZerosDoNotReachTheApprovalRequest() {
        String zeros = "0".repeat(130);
        CommandResult request = set("USD", "2026-01-30", zeros + "16700.5", zeros + "16825", zeros + "16950.25");
        assertCompleted(bank.approve("FINANCE02", request));
        assertThat(jdbc.sql("select request_summary from v_approval where approval_id = ?").param(request.approvalId())
                .query(String.class).single()).isEqualTo("Rates USD of 2026-01-30: buy 16700.5, mid 16825, sell 16950.25");
    }

    /** Every row but the last ones breaks a later rule as well, so the field shows the order. */
    @ParameterizedTest
    @CsvSource({
        "IDR, 2026-02-02, 0, 0, 0, currency",
        "JPY, 2026-02-02, 0, 0, 0, currency",
        "USD, 2026-01-31, 0, 0, 0, rateDate",
        "USD, 2026-01-30, 0, 0, 0, buy",
        "USD, 2026-01-30, 3, 2.0000000, 1, mid",
        "USD, 2026-01-30, 3, 2, 1000000000, sell",
        "USD, 2026-01-30, 3, 2, 1, buy",
        "USD, 2026-01-30, 1, 3, 2.999999, mid"
    })
    void checksRunInTheOrderOfTheContract(String currency, String date, String buy, String mid, String sell, String field) {
        CommandResult refused = set(currency, date, buy, mid, sell);
        assertRefused(refused, ErrorCode.VALIDATION_FAILED);
        assertThat(refused.error().field()).isEqualTo(field);
        assertThat(bank.count("approval")).isZero();
    }
}
