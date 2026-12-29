package io.nexus400.reference.loan;

import io.nexus400.core.money.Currency;
import io.nexus400.rules.LoanCharges;
import java.math.BigDecimal;
import java.time.LocalDate;

/** The terms of a loan, fixed when it was granted. What is still owed is the balance of its account. */
public record Loan(String accountNo, String settlementAccountNo, BigDecimal principal, BigDecimal rate, BigDecimal penaltyRate,
        int termMonths, LocalDate startDate, BigDecimal payment, Status status) {

    public enum Status { ACTIVE, PAID_OFF }

    LoanCharges charges(Currency currency) {
        return new LoanCharges(rate, penaltyRate, currency);
    }
}
