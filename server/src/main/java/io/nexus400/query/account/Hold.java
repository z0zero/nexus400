package io.nexus400.query.account;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/** A row of V_HOLD. */
public record Hold(
        String holdId,
        String accountNo,
        BigDecimal amount,
        String reason,
        String status,
        String placedBy,
        LocalDateTime placedAt,
        String releasedBy,
        LocalDateTime releasedAt) {

    static final String COLUMNS = """
            hold_id, account_no, amount, reason, hold_status as status, placed_by, placed_at, released_by, released_at
            """;
}
