package io.nexus400.query.deposit;

import java.math.BigDecimal;
import java.time.LocalDate;

/** A row of V_TERM_DEPOSIT. */
public record TermDepositSummary(
        String accountNo,
        String cifNo,
        String customerName,
        String branch,
        String productCode,
        String linkedAccountNo,
        BigDecimal principal,
        BigDecimal rate,
        int termMonths,
        LocalDate startDate,
        LocalDate maturityDate,
        String instruction,
        String status,
        BigDecimal accruedPosted,
        int rolloverCount) {

    static final String COLUMNS = """
            account_no, cif_no, customer_name, branch_code as branch, product_code, linked_account_no, principal, rate, term_months,
            start_date, maturity_date, instruction, td_status as status, accrued_posted, rollover_count
            """;
}
