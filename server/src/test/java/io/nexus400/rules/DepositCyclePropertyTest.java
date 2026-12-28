package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.constraints.BigRange;
import net.jqwik.api.constraints.IntRange;
import net.jqwik.api.constraints.Scale;
import net.jqwik.time.api.constraints.DateRange;

class DepositCyclePropertyTest {

    @Property
    void maturityLiesInTheMonthTheTermNamesAndNeverAfterTheStartDay(
            @ForAll @DateRange(min = "2024-01-01", max = "2032-12-31") LocalDate start, @ForAll @IntRange(min = 1, max = 60) int months) {
        LocalDate maturity = DepositCycle.starting(start, months, BigDecimal.TEN, BigDecimal.ONE).maturityDate();
        assertThat(maturity.withDayOfMonth(1)).isEqualTo(start.withDayOfMonth(1).plusMonths(months));
        assertThat(maturity.getDayOfMonth()).isEqualTo(Math.min(start.getDayOfMonth(), maturity.lengthOfMonth()));
    }

    @Property
    void interestGrowsWithTimeAndStopsAtMaturity(
            @ForAll @BigRange(min = "8000000", max = "5000000000") @Scale(0) BigDecimal principal,
            @ForAll @BigRange(min = "0", max = "15") @Scale(6) BigDecimal rate,
            @ForAll @IntRange(max = 400) int days) {
        DepositCycle cycle = DepositCycle.starting(LocalDate.of(2026, 1, 30), 12, principal, rate);
        LocalDate date = cycle.startDate().plusDays(days);
        assertThat(cycle.accruedUntil(date)).isLessThanOrEqualTo(cycle.accruedUntil(date.plusDays(1)))
                .isLessThanOrEqualTo(cycle.accruedUntil(cycle.maturityDate()));
    }
}
