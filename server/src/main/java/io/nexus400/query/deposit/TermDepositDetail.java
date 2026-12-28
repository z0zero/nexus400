package io.nexus400.query.deposit;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.math.BigDecimal;

/** @param projection what the running cycle will pay, or null when the deposit has ended */
public record TermDepositDetail(@JsonUnwrapped TermDepositSummary deposit, BigDecimal accruedInterest, Projection projection) {

    public record Projection(BigDecimal grossInterest, BigDecimal tax, BigDecimal netInterest) {
    }
}
