package io.nexus400.rules;

import io.nexus400.core.catalog.Product.RateTier;
import java.math.BigDecimal;
import java.util.Comparator;
import java.util.List;

/** Daily interest of savings and giro accounts. */
public final class SavingsInterest {

    private SavingsInterest() {
    }

    /** The annual percentage of the highest tier the balance reaches. It applies to the whole balance. */
    public static BigDecimal rate(List<RateTier> tiers, BigDecimal balance) {
        return tiers.stream().filter(tier -> tier.minBalance().compareTo(balance) <= 0).max(Comparator.comparing(RateTier::minBalance))
                .map(RateTier::rate).orElse(BigDecimal.ZERO);
    }

    /** Simple interest, actual/365, rounded once at the end to six decimals. */
    public static BigDecimal accrued(BigDecimal balance, BigDecimal ratePercent, long days) {
        return new SimpleInterestBasis(balance, ratePercent, days).toAccrual();
    }
}
