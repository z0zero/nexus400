package io.nexus400.rules;

import io.nexus400.core.catalog.ParameterDefinition;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.util.regex.Pattern;

/** Which texts a bank parameter accepts as its value. */
public final class ParameterValues {

    /** Decimals count as written, so a seventh one is refused even when it is zero. */
    private static final Pattern RATE = Pattern.compile("[0-9]+(\\.[0-9]{1,6})?");
    private static final Pattern INTEGER = Pattern.compile("[0-9]{1,9}");
    private static final BigDecimal MAX_RATE = BigDecimal.valueOf(100);

    private ParameterValues() {
    }

    /**
     * Refuses a value that does not fit the type and range of the parameter.
     *
     * @param base the currency of money parameters
     * @param maxAmount the largest amount any command may carry
     */
    public static void require(ParameterDefinition parameter, String value, Currency base, BigDecimal maxAmount) {
        switch (parameter.type()) {
            case RATE -> require(isRate(value), "Expected a percentage from 0 to 100 with at most 6 decimals.");
            case INTEGER -> require(isInteger(value, parameter.min(), parameter.max()),
                    "Expected a whole number from " + parameter.min() + " to " + parameter.max() + ".");
            case MONEY_IDR -> require(isAmount(value, base, maxAmount),
                    "Expected an amount in " + base.code() + " that can be posted, at most " + Money.text(maxAmount) + ".");
        }
    }

    private static void require(boolean accepted, String expectation) {
        if (!accepted) {
            throw NxException.invalid("value", expectation);
        }
    }

    private static boolean isRate(String value) {
        return RATE.matcher(value).matches() && new BigDecimal(value).compareTo(MAX_RATE) <= 0;
    }

    private static boolean isInteger(String value, int min, int max) {
        if (!INTEGER.matcher(value).matches()) {
            return false;
        }
        int number = Integer.parseInt(value);
        return number >= min && number <= max;
    }

    private static boolean isAmount(String value, Currency base, BigDecimal maxAmount) {
        return Money.parsePlain(value)
                .filter(amount -> amount.compareTo(maxAmount) <= 0)
                .filter(amount -> Money.fitsPostingScale(amount, base))
                .isPresent();
    }
}
