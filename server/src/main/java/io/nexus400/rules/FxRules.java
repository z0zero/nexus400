package io.nexus400.rules;

import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.core.money.Rounding;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Exchange rates in rupiah per unit of a foreign currency. */
public final class FxRules {

    /** Decimals are counted as written, so a seventh one is refused even when it is zero. */
    private static final Pattern RATE = Pattern.compile("0*([0-9]{1,9}(\\.[0-9]{1,6})?)");

    private FxRules() {
    }

    /** Reads a rate above zero with at most nine digits before and six behind the point. */
    public static Optional<BigDecimal> parseRate(String text) {
        return Optional.of(RATE.matcher(text)).filter(Matcher::matches).map(rate -> new BigDecimal(rate.group(1)))
                .filter(Money::isPositive);
    }

    /** A rate serves its own date and a limited number of days after it. */
    public static boolean usable(LocalDate rateDate, LocalDate onDate, int maxAgeDays) {
        return !rateDate.isAfter(onDate) && !rateDate.plusDays(maxAgeDays).isBefore(onDate);
    }

    /** The rupiah side of a deal. */
    public static BigDecimal rupiah(BigDecimal foreignAmount, BigDecimal rate, Currency rupiah) {
        return Rounding.round(foreignAmount.multiply(rate), rupiah);
    }
}
