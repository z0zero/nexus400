package io.nexus400.query.recon;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * A row of V_EXCEPTION.
 *
 * @param branch null for a finding about the whole bank
 * @param sourceRef journal, order or reconciliation run behind the exception, or null
 */
public record ExceptionItem(
        String exceptionId,
        @JsonProperty("type") String exceptionType,
        LocalDate businessDate,
        String branch,
        BigDecimal amount,
        String currency,
        String sourceRef,
        String detail,
        ExceptionStatus status,
        LocalDateTime openedAt,
        String resolvedBy,
        LocalDateTime resolvedAt,
        String resolutionNote) {

    static final String COLUMNS = """
            exception_id, exception_type, business_date, branch_code as branch, amount, currency, source_ref, detail,
            exception_status as status, opened_at, resolved_by, resolved_at, resolution_note
            """;
}
