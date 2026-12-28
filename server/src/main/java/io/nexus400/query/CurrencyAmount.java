package io.nexus400.query;

import java.math.BigDecimal;

public record CurrencyAmount(String currency, BigDecimal amount) {

    /** The other amount has to be in the same currency. */
    public CurrencyAmount plus(CurrencyAmount other) {
        return new CurrencyAmount(currency, amount.add(other.amount));
    }
}
