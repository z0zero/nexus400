package io.nexus400.query.suspense;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** A row of V_SUSPENSE. */
public record SuspenseItem(
        String suspenseId,
        String rail,
        String toAccountNo,
        BigDecimal amount,
        String currency,
        String reason,
        String senderBank,
        String senderName,
        SuspenseStatus status,
        String reference,
        String resolutionReference,
        LocalDate businessDate,
        LocalDateTime createdAt,
        LocalDateTime resolvedAt) {

    static final String COLUMNS = """
            suspense_id, rail, to_account_no, amount, currency, reason, sender_bank, sender_name, suspense_status as status, reference,
            resolution_reference, business_date, created_at, resolved_at
            """;
}
