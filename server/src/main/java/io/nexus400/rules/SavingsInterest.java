package io.nexus400.rules;

import io.nexus400.core.catalog.Product.RateTier;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Comparator;
import java.util.List;

/** Daily interest of savings and giro accounts. */
public final class SavingsInterest {

    private static final int ACCRUAL_SCALE = 6;
    /** Percent times days of a year. */
    private static final BigDecimal DIVISOR = new BigDecimal("36500");

    private SavingsInterest() {
    }

    /** The annual percentage of the highest tier the balance reaches. It applies to the whole balance. */
    public static BigDecimal rate(List<RateTier> tiers, BigDecimal balance) {
        return tiers.stream().filter(tier -> tier.minBalance().compareTo(balance) <= 0).max(Comparator.comparing(RateTier::minBalance))
                .map(RateTier::rate).orElse(BigDecimal.ZERO);
    }

    /** Simple interest, actual/365, rounded once at the end to six decimals. */
    public static BigDecimal accrued(BigDecimal balance, BigDecimal ratePercent, long days) {
        return balance.multiply(ratePercent).multiply(BigDecimal.valueOf(days)).divide(DIVISOR, ACCRUAL_SCALE, RoundingMode.HALF_UP);
    }
}
