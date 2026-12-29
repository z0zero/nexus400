package io.nexus400.rules;

import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.core.money.Rounding;
import java.math.BigDecimal;

/**
 * Withholding tax on deposit interest.
 *
 * @param exemptUpTo largest rupiah balance whose interest stays untaxed; interest in other currencies is always taxed
 */
public record InterestTax(BigDecimal ratePercent, BigDecimal exemptUpTo) {

    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

    /** @param balance ledger balance before the interest is credited, or the principal of a term deposit */
    public BigDecimal on(BigDecimal gross, BigDecimal balance, Currency currency) {
        boolean exempt = currency.base() && balance.compareTo(exemptUpTo) <= 0;
        return exempt ? Money.ZERO : Rounding.round(gross.multiply(ratePercent).divide(HUNDRED), currency);
    }
}
