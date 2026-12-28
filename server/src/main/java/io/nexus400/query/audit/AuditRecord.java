package io.nexus400.query.audit;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** A row of V_AUDIT: what came of one command, or of one repetition of it. */
public record AuditRecord(
        long auditNo,
        LocalDateTime occurredAt,
        LocalDate businessDate,
        String userId,
        String role,
        String branch,
        String channel,
        String operation,
        String requestKey,
        String outcome,
        boolean replayed,
        String errorCode,
        String reference,
        String approvalId,
        String correlationId,
        String payloadDigest,
        int executionMs) {

    static final String COLUMNS = """
            audit_no, occurred_at, business_date, user_id, role_code as role, branch_code as branch, channel, operation, request_key,
            outcome, case when replayed = 'Y' then 1 else 0 end as replayed, error_code, reference, approval_id, correlation_id,
            payload_digest, execution_ms
            """;
}
