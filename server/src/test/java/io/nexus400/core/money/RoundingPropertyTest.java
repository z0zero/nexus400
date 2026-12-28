package io.nexus400.core.money;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.constraints.BigRange;
import net.jqwik.api.constraints.Scale;

class RoundingPropertyTest {

    private static final Currency RUPIAH = new Currency("IDR", "Rupiah", 0, "Rp", true);
    private static final Currency DOLLAR = new Currency("USD", "US dollar", 2, "$", false);

    @Property
    void roundingMovesAnAmountByAtMostHalfAUnit(@ForAll @BigRange(min = "0", max = "999999999999") @Scale(8) BigDecimal value) {
        assertThat(Rounding.round(value, RUPIAH).subtract(value).abs()).isLessThanOrEqualTo(new BigDecimal("0.5"));
        assertThat(Rounding.round(value, DOLLAR).subtract(value).abs()).isLessThanOrEqualTo(new BigDecimal("0.005"));
    }

    @Property
    void aRoundedAmountFitsThePostingScaleAndStaysTheSame(
            @ForAll @BigRange(min = "0", max = "999999999999") @Scale(8) BigDecimal value) {
        BigDecimal rounded = Rounding.round(value, RUPIAH);
        assertThat(Money.fitsPostingScale(rounded, RUPIAH)).isTrue();
        assertThat(Rounding.round(rounded, RUPIAH)).isEqualTo(rounded);
        assertThat(rounded.scale()).isEqualTo(Money.STORAGE_SCALE);
    }

    @Property
    void aHalfRoundsAwayFromZero(@ForAll @BigRange(min = "0", max = "999999999") @Scale(0) BigDecimal whole) {
        assertThat(Rounding.round(whole.add(new BigDecimal("0.5")), RUPIAH)).isEqualByComparingTo(whole.add(BigDecimal.ONE));
    }

    @Property
    void roundingKeepsTheOrderOfAmounts(@ForAll @BigRange(min = "0", max = "9999999") @Scale(6) BigDecimal one,
            @ForAll @BigRange(min = "0", max = "9999999") @Scale(6) BigDecimal other) {
        assertThat(Rounding.round(one.min(other), DOLLAR)).isLessThanOrEqualTo(Rounding.round(one.max(other), DOLLAR));
    }
}
