package io.nexus400.query.account;

import io.nexus400.core.catalog.ProductKind;
import java.math.BigDecimal;
import java.time.LocalDate;

/** A row of V_ACCOUNT. */
public record AccountSummary(
        String accountNo,
        String cifNo,
        String customerName,
        String branch,
        String productCode,
        ProductKind kind,
        String controlGl,
        String currency,
        String status,
        String restriction,
        BigDecimal ledgerBalance,
        BigDecimal holdBalance,
        BigDecimal availableBalance,
        BigDecimal accruedInterest,
        BigDecimal accruedPosted,
        LocalDate openedOn,
        LocalDate closedOn,
        LocalDate lastCustomerTxnOn,
        LocalDate reactivatedOn) {

    static final String COLUMNS = """
            account_no, cif_no, customer_name, branch_code as branch, product_code, product_kind as kind, control_gl, currency,
            account_status as status, restriction, ledger_balance, hold_balance, available_balance, accrued_interest, accrued_posted,
            opened_on, closed_on, last_customer_txn_on, reactivated_on
            """;
}
