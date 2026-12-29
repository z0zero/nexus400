package io.nexus400.query.loan;

import io.nexus400.rules.LoanCharges;
import java.math.BigDecimal;
import java.time.LocalDate;

/** A row of V_LOAN_INSTALMENT. */
public record LoanInstalment(int number, LocalDate dueDate, BigDecimal principal, BigDecimal interest, BigDecimal penalty, String status,
        LocalDate recognisedOn, LocalDate paidOn, String paidReference) {

    static final String COLUMNS = """
            instalment_no as number, due_date, principal, interest, penalty, instalment_status as status, recognised_on, paid_on,
            paid_reference
            """;

    LoanCharges.Position position() {
        return new LoanCharges.Position(dueDate, principal, interest, recognisedOn, "PAID".equals(status));
    }
}
