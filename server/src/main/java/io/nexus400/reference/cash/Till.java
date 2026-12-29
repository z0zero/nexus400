package io.nexus400.reference.cash;

import java.math.BigDecimal;
import java.time.LocalDate;

/** A till session under lock. */
public record Till(String tillId, String userId, String branch, LocalDate businessDate, String currency, BigDecimal opening,
        BigDecimal cashIn, BigDecimal cashOut, boolean open) {

    public BigDecimal expected() {
        return opening.add(cashIn).subtract(cashOut);
    }
}
