package io.nexus400.query.risk;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** A row of V_RISK_FLAG. */
public record RiskFlag(
        String flagId,
        String rule,
        String reference,
        String accountNo,
        String cifNo,
        BigDecimal amount,
        LocalDate businessDate,
        String status,
        String detail,
        LocalDateTime createdAt,
        String disposedBy,
        LocalDateTime disposedAt,
        String dispositionNote) {

    public static final String COLUMNS = """
            flag_id, rule_code as rule, reference, account_no, cif_no, amount, business_date, flag_status as status, detail,
            created_at, disposed_by, disposed_at, disposition_note
            """;
}
