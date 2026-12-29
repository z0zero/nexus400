package io.nexus400.rules;

import io.nexus400.core.catalog.ParameterDefinition;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.util.Optional;
import java.util.regex.Pattern;

/** Which texts a bank parameter accepts as its value, and how the bank writes them. */
public final class ParameterValues {

    /** Decimals count as written, so a seventh one is refused even when it is zero. */
    private static final Pattern RATE = Pattern.compile("[0-9]+(\\.[0-9]{1,6})?");
    private static final Pattern INTEGER = Pattern.compile("[0-9]{1,9}");
    private static final BigDecimal MAX_RATE = BigDecimal.valueOf(100);
    private static final int RATE_DECIMALS = 6;

    private ParameterValues() {
    }

    /**
     * Returns the value in the written form of its type, which does not depend on how it was entered.
     *
     * @param base the currency of money parameters
     * @param maxAmount the largest amount any command may carry
     * @throws NxException when the value does not fit the type and range of the parameter
     */
    public static String written(ParameterDefinition parameter, String value, Currency base, BigDecimal maxAmount) {
        return switch (parameter.type()) {
            case RATE -> accepted(rate(value), "Expected a percentage from 0 to 100 with at most 6 decimals.");
            case INTEGER -> accepted(integer(value, parameter.min(), parameter.max()),
                    "Expected a whole number from " + parameter.min() + " to " + parameter.max() + ".");
            case MONEY_IDR -> accepted(amount(value, base, maxAmount),
                    "Expected an amount in " + base.code() + " that can be posted, at most " + Money.text(maxAmount) + ".");
        };
    }

    private static String accepted(Optional<String> written, String expectation) {
        return written.orElseThrow(() -> NxException.invalid("value", expectation));
    }

    private static Optional<String> rate(String value) {
        return Optional.of(value).filter(text -> RATE.matcher(text).matches()).map(BigDecimal::new)
                .filter(rate -> rate.compareTo(MAX_RATE) <= 0)
                .map(rate -> rate.setScale(RATE_DECIMALS).toPlainString());
    }

    private static Optional<String> integer(String value, int min, int max) {
        return Optional.of(value).filter(text -> INTEGER.matcher(text).matches()).map(Integer::valueOf)
                .filter(number -> number >= min && number <= max)
                .map(String::valueOf);
    }

    private static Optional<String> amount(String value, Currency base, BigDecimal maxAmount) {
        return Money.parsePlain(value)
                .filter(amount -> amount.compareTo(maxAmount) <= 0)
                .filter(amount -> Money.fitsPostingScale(amount, base))
                .map(Money::text);
    }
}
