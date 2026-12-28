package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.catalog.Product.RateTier;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Rounding;
import java.math.BigDecimal;
import java.math.MathContext;
import java.util.List;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.constraints.BigRange;
import net.jqwik.api.constraints.IntRange;
import net.jqwik.api.constraints.Scale;
import net.jqwik.api.constraints.Size;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class SavingsInterestTest {

    private static final List<RateTier> SAVINGS = CatalogLoader.load().product("SAV-REG").rateTiers();
    private static final Currency RUPIAH = new Currency("IDR", "Rupiah", 0, "Rp", true);

    @ParameterizedTest
    @CsvSource({
        "0.01, 0.500000",
        "9999999.99, 0.500000",
        "10000000.00, 1.500000",
        "99999999.99, 1.500000",
        "100000000.00, 2.250000",
        "999999999999.99, 2.250000"
    })
    void theHighestTierTheBalanceReachesDecides(BigDecimal balance, String rate) {
        assertThat(SavingsInterest.rate(SAVINGS, balance)).isEqualTo(rate);
        assertThat(SavingsInterest.rate(SAVINGS.reversed(), balance)).isEqualTo(rate);
    }

    @Test
    void aBalanceBelowEveryTierEarnsNothing() {
        assertThat(SavingsInterest.rate(List.of(new RateTier(BigDecimal.TEN, BigDecimal.ONE)), BigDecimal.ONE)).isZero();
    }

    /** 12500000 * 1.5 * 3 / 36500 = 1541.0958904... and 73 * 0.0005 / 36500 = 0.000001 with its halves. */
    @ParameterizedTest
    @CsvSource({
        "12500000.00, 1.500000, 3, 1541.095890",
        "7800000.00, 0.500000, 3, 320.547945",
        "850000000.00, 0.500000, 3, 34931.506849",
        "300.00, 0.250000, 3, 0.006164",
        "36500.00, 1.000000, 1, 1.000000",
        "73.00, 0.000250, 1, 0.000001",
        "73.00, 0.000249, 1, 0.000000",
        "29300000.00, 0.000000, 3, 0.000000"
    })
    void interestIsRoundedOnceToSixDecimals(BigDecimal balance, BigDecimal rate, long days, String expected) {
        assertThat(SavingsInterest.accrued(balance, rate, days)).isEqualTo(expected);
    }

    @Property
    void theRoundedInterestIsTheNearestMillionth(@ForAll @BigRange(min = "0.01", max = "99999999999999999.99") @Scale(2) BigDecimal balance,
            @ForAll @BigRange(min = "0", max = "999.999999") @Scale(6) BigDecimal rate, @ForAll @IntRange(min = 1, max = 30) int days) {
        BigDecimal accrued = SavingsInterest.accrued(balance, rate, days);
        BigDecimal scaledError = accrued.multiply(new BigDecimal(36500))
                .subtract(balance.multiply(rate, MathContext.UNLIMITED).multiply(new BigDecimal(days))).abs();
        assertThat(accrued.scale()).isEqualTo(6);
        assertThat(scaledError).isLessThanOrEqualTo(new BigDecimal("0.0000005").multiply(new BigDecimal(36500)));
    }

    /** What the ledger owes never drifts from the exact total, however many days it was posted in. */
    @Property
    void postingTheRoundedRunningTotalLosesNothing(
            @ForAll @Size(min = 1, max = 31) List<@BigRange(min = "0", max = "99999.999999") @Scale(6) BigDecimal> daily) {
        BigDecimal total = BigDecimal.ZERO;
        BigDecimal ledger = BigDecimal.ZERO;
        for (BigDecimal accrued : daily) {
            total = total.add(accrued);
            BigDecimal delta = Rounding.round(total, RUPIAH).subtract(ledger);
            assertThat(delta).isNotNegative();
            ledger = ledger.add(delta);
        }
        assertThat(ledger.subtract(total).abs()).isLessThanOrEqualTo(new BigDecimal("0.5"));
    }
}
