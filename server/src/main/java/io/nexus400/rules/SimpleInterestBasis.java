package io.nexus400.rules;

import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;

/**
 * Simple interest with the day count actual/365, as deposits and loans use it. The amount is kept as an exact product until the
 * one division at the end, so a result is never rounded twice.
 */
record SimpleInterestBasis(BigDecimal balance, BigDecimal ratePercent, long days) {

    private static final BigDecimal PERCENT_DAYS_PER_YEAR = BigDecimal.valueOf(36_500);
    private static final int ACCRUAL_SCALE = 6;

    /** Interest never runs backwards: when the end lies before the start there are no days. */
    static SimpleInterestBasis between(LocalDate from, LocalDate until, BigDecimal balance, BigDecimal ratePercent) {
        return new SimpleInterestBasis(balance, ratePercent, Math.max(0, ChronoUnit.DAYS.between(from, until)));
    }

    /** Interest that is not posted yet keeps six decimals. */
    BigDecimal toAccrual() {
        return toScale(ACCRUAL_SCALE);
    }

    private BigDecimal toScale(int scale) {
        return balance.multiply(ratePercent).multiply(BigDecimal.valueOf(days))
                .divide(PERCENT_DAYS_PER_YEAR, scale, RoundingMode.HALF_UP);
    }

    BigDecimal toPosting(Currency currency) {
        return toScale(currency.postingScale()).setScale(Money.STORAGE_SCALE, RoundingMode.UNNECESSARY);
    }
}
