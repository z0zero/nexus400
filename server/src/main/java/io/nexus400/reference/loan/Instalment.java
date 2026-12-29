package io.nexus400.reference.loan;

import io.nexus400.rules.LoanCharges;
import java.math.BigDecimal;
import java.time.LocalDate;

/**
 * One line of a repayment plan.
 *
 * @param recognisedOn business date on which it became due and its interest became income, or null before that
 */
public record Instalment(String accountNo, int number, LocalDate dueDate, BigDecimal principal, BigDecimal interest, State state,
        LocalDate recognisedOn) {

    public enum State { SCHEDULED, DUE, PAID, CANCELLED }

    LoanCharges.Position position() {
        return new LoanCharges.Position(dueDate, principal, interest, recognisedOn, state == State.PAID);
    }
}
