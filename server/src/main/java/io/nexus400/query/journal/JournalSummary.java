package io.nexus400.query.journal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** A row of V_JOURNAL. */
public record JournalSummary(
        String reference,
        String txnCode,
        LocalDate businessDate,
        LocalDate valueDate,
        String originBranch,
        String channel,
        String maker,
        String checker,
        String narrative,
        JournalStatus status,
        String reversalOf,
        String reversedBy,
        BigDecimal amount,
        String currency,
        int lineCount,
        LocalDateTime postedAt) {

    public static final String COLUMNS = """
            reference, txn_code, business_date, value_date, origin_branch, channel, maker, checker, narrative,
            journal_status as status, reversal_of, reversed_by, amount, currency, line_count, posted_at
            """;
}
