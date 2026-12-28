package io.nexus400.query.cash;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** A row of V_TILL with the name of its owner. Counted and difference amounts are null while the till is open. */
public record Till(
        String tillId,
        String userId,
        String userName,
        String branch,
        LocalDate businessDate,
        String currency,
        BigDecimal openingAmount,
        BigDecimal cashIn,
        BigDecimal cashOut,
        BigDecimal expectedAmount,
        BigDecimal countedAmount,
        BigDecimal differenceAmount,
        String status,
        LocalDateTime openedAt,
        LocalDateTime closedAt,
        String closedBy) {

    static final String COLUMNS = """
            t.till_id, t.user_id, u.user_name, t.branch_code as branch, t.business_date, t.currency, t.opening_amount, t.cash_in,
            t.cash_out, t.expected_amount, t.counted_amount, t.difference_amount, t.till_status as status, t.opened_at, t.closed_at,
            t.closed_by
            """;
}
