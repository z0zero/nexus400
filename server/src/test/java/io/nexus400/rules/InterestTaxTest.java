package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.money.Currency;
import java.math.BigDecimal;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class InterestTaxTest {

    private static final InterestTax TAX = new InterestTax(new BigDecimal("20"), new BigDecimal("7500000.00"));

    @ParameterizedTest
    @CsvSource({
        "IDR, 0, 1541.00, 7500000.00, 0.00",
        "IDR, 0, 1541.00, 7500000.01, 308.00",
        "IDR, 0, 1542.50, 9000000.00, 309.00",
        "USD, 2, 0.08, 10.00, 0.02",
        "IDR, 0, 0.00, 9000000.00, 0.00"
    })
    void smallRupiahBalancesAreExemptAndNothingElseIs(String currency, int scale, BigDecimal gross, BigDecimal balance, String expected) {
        Currency terms = new Currency(currency, currency, scale, currency, "IDR".equals(currency));
        assertThat(TAX.on(gross, balance, terms)).isEqualTo(expected);
    }
}
