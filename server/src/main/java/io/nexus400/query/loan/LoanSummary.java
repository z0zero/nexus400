package io.nexus400.query.loan;

import java.math.BigDecimal;
import java.time.LocalDate;

/** A row of V_LOAN. */
public record LoanSummary(
        String accountNo,
        String cifNo,
        String customerName,
        String branch,
        String productCode,
        String settlementAccountNo,
        BigDecimal principal,
        BigDecimal outstanding,
        BigDecimal rate,
        BigDecimal penaltyRate,
        int termMonths,
        LocalDate startDate,
        BigDecimal payment,
        String status,
        int dueCount,
        LocalDate oldestDueDate) {

    static final String COLUMNS = """
            account_no, cif_no, customer_name, branch_code as branch, product_code, settlement_account_no, principal, outstanding, rate,
            penalty_rate, term_months, start_date, payment, loan_status as status, due_count, oldest_due_date
            """;
}
