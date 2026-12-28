package io.nexus400.query.audit;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * A row of V_AUDIT_SEAL.
 *
 * @param firstAuditNo null when the seal covers no record, like {@code lastAuditNo}
 * @param previousDigest null for the first seal
 */
public record AuditSeal(LocalDate businessDate, long recordCount, Long firstAuditNo, Long lastAuditNo, String digest,
        String previousDigest, LocalDateTime sealedAt) {

    static final String COLUMNS =
            "business_date, record_count, first_audit_no, last_audit_no, digest, previous_digest, sealed_at";
}
