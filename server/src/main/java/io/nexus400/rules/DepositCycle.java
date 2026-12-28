package io.nexus400.rules;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;

/** One term of a term deposit. Its interest is always computed from the start, so that daily rounding cannot add up. */
public record DepositCycle(BigDecimal principal, BigDecimal rate, LocalDate startDate, LocalDate maturityDate) {

    private static final int ACCRUAL_SCALE = 6;

    /** A term that ends on the same day of the month, or on the last day of a shorter month. */
    public static DepositCycle starting(LocalDate startDate, int termMonths, BigDecimal principal, BigDecimal rate) {
        return new DepositCycle(principal, rate, startDate, startDate.plusMonths(termMonths));
    }

    /** Days that bear interest until the date. Nothing accrues after maturity. */
    public int daysUntil(LocalDate date) {
        return Math.toIntExact(ChronoUnit.DAYS.between(startDate, capped(date)));
    }

    /** Interest earned from the start until the date, with six decimals. */
    public BigDecimal accruedUntil(LocalDate date) {
        return SimpleInterestBasis.between(startDate, capped(date), principal, rate).toScale(ACCRUAL_SCALE);
    }

    private LocalDate capped(LocalDate date) {
        return date.isBefore(maturityDate) ? date : maturityDate;
    }
}
