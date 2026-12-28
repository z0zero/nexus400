package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.money.Currency;
import java.math.BigDecimal;
import java.time.LocalDate;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.constraints.BigRange;
import net.jqwik.api.constraints.IntRange;
import net.jqwik.api.constraints.Scale;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class FxRulesTest {

    private static final Currency RUPIAH = new Currency("IDR", "Rupiah", 0, "Rp", true);
    private static final LocalDate RATE_DATE = LocalDate.of(2026, 1, 30);

    @ParameterizedTest
    @CsvSource({
        "16650, 16650",
        "16700.5, 16700.5",
        "0.000001, 0.000001",
        "999999999.999999, 999999999.999999",
        "00016650.10, 16650.10",
        "0000000000000000001, 1"
    })
    void ratesArePlainDecimals(String text, BigDecimal rate) {
        assertThat(FxRules.parseRate(text)).contains(rate);
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "0.000000", "1000000000", "1.0000000", "16600.1234567", "16,600", "-1", "+1", "1e3", "1.", ".5", " 1", "1 ", "",
        "١"})
    void everythingElseIsNoRate(String text) {
        assertThat(FxRules.parseRate(text)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"2026-01-29, false", "2026-01-30, true", "2026-02-02, true", "2026-02-03, false"})
    void aRateServesUntilItsMaximumAge(LocalDate onDate, boolean usable) {
        assertThat(FxRules.usable(RATE_DATE, onDate, 3)).isEqualTo(usable);
    }

    /** 100.45 * 19450 = 1953752.5 is the half that has to go up. */
    @ParameterizedTest
    @CsvSource({
        "100.00, 16650.000000, 1665000.00",
        "100.45, 19450.000000, 1953753.00",
        "0.01, 16849.000000, 168.00",
        "0.01, 16850.000000, 169.00",
        "0.01, 49.999999, 0.00",
        "0.01, 50.000000, 1.00"
    })
    void rupiahIsRoundedHalfUpToWholeUnits(BigDecimal foreign, BigDecimal rate, String expected) {
        assertThat(FxRules.rupiah(foreign, rate, RUPIAH)).isEqualTo(expected);
    }

    @Property
    void roundingMovesAnAmountByHalfAUnitAtMost(@ForAll @BigRange(min = "0.01", max = "999999999.99") @Scale(2) BigDecimal foreign,
            @ForAll @BigRange(min = "0.000001", max = "99999.999999") @Scale(6) BigDecimal rate) {
        BigDecimal rupiah = FxRules.rupiah(foreign, rate, RUPIAH);
        assertThat(rupiah.stripTrailingZeros().scale()).isNotPositive();
        assertThat(rupiah.subtract(foreign.multiply(rate)).abs()).isLessThanOrEqualTo(new BigDecimal("0.5"));
    }

    @Property
    void everyStoredRateCanBeReadBack(@ForAll @BigRange(min = "0.000001", max = "999999999.999999") @Scale(6) BigDecimal rate) {
        assertThat(FxRules.parseRate(rate.toPlainString())).contains(rate);
    }

    @Property
    void aRateIsUsableOnExactlyTheDaysOfItsAge(@ForAll @IntRange(min = -40, max = 40) int distance,
            @ForAll @IntRange(min = 0, max = 30) int maxAgeDays) {
        assertThat(FxRules.usable(RATE_DATE, RATE_DATE.plusDays(distance), maxAgeDays)).isEqualTo(distance >= 0 && distance <= maxAgeDays);
    }
}
