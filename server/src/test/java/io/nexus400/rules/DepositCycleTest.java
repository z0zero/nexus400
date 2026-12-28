package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class DepositCycleTest {

    private static final BigDecimal TEN_MILLION = new BigDecimal("10000000.00");
    private static final BigDecimal RATE = new BigDecimal("3.25");

    @ParameterizedTest
    @CsvSource({
        "2026-01-02, 1, 2026-02-02",
        "2026-01-30, 1, 2026-02-28",
        "2026-01-30, 3, 2026-04-30",
        "2026-08-31, 6, 2027-02-28",
        "2027-11-30, 3, 2028-02-29",
        "2026-01-30, 12, 2027-01-30"
    })
    void maturityIsTheSameDayOrTheEndOfAShorterMonth(LocalDate start, int months, LocalDate maturity) {
        assertThat(DepositCycle.starting(start, months, TEN_MILLION, RATE).maturityDate()).isEqualTo(maturity);
    }

    /** 10,000,000 at 3.25 % earn 10000000 * 3.25 / 36500 = 890.4109589 a day. */
    @ParameterizedTest
    @CsvSource({
        "2026-01-02, 0, 0.000000",
        "2026-01-03, 1, 890.410959",
        "2026-01-30, 28, 24931.506849",
        "2026-02-02, 31, 27602.739726",
        "2026-02-03, 31, 27602.739726",
        "2026-12-31, 31, 27602.739726"
    })
    void interestRunsFromTheStartToMaturityAndNoFurther(LocalDate until, int days, String accrued) {
        DepositCycle cycle = DepositCycle.starting(LocalDate.of(2026, 1, 2), 1, TEN_MILLION, RATE);
        assertThat(cycle.daysUntil(until)).isEqualTo(days);
        assertThat(cycle.accruedUntil(until)).isEqualTo(accrued);
    }

    @Test
    void nothingAccruesBeforeTheStart() {
        DepositCycle cycle = DepositCycle.starting(LocalDate.of(2026, 1, 2), 1, TEN_MILLION, RATE);
        assertThat(cycle.accruedUntil(LocalDate.of(2025, 12, 31))).isZero();
    }
}
