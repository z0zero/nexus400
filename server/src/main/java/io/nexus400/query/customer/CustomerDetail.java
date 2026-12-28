package io.nexus400.query.customer;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import io.nexus400.query.CurrencyAmount;
import java.math.BigDecimal;
import java.util.List;

/** @param deposits ledger balance per currency of the savings, giro and term deposit accounts that are not closed */
public record CustomerDetail(@JsonUnwrapped CustomerSummary customer, String email, String phone, List<CurrencyAmount> deposits,
        BigDecimal loansOutstandingIdr) {
}
