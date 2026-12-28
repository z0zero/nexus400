package io.nexus400.query.loan;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import io.nexus400.rules.LoanCharges.Payoff;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** @param payoffQuote what LOAN_PAYOFF would post now, or null when the loan is repaid */
public record LoanDetail(@JsonUnwrapped LoanSummary loan, List<LoanInstalment> instalments, PayoffQuote payoffQuote) {

    public record PayoffQuote(LocalDate businessDate, BigDecimal principal, BigDecimal interestDue, BigDecimal accruedInterest,
            BigDecimal penalty, BigDecimal total) {

        static PayoffQuote of(LocalDate businessDate, Payoff payoff) {
            return new PayoffQuote(businessDate, payoff.principal(), payoff.interestDue(), payoff.accruedInterest(), payoff.penalty(),
                    payoff.total());
        }
    }
}
