package io.nexus400.query.approval;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * A row of V_APPROVAL.
 *
 * @param amount what the authority of the checker has to cover, or null
 * @param reference journal posted on approval, or null
 */
public record Approval(
        String approvalId,
        String operation,
        String summary,
        String channel,
        String originBranch,
        String maker,
        String checker,
        ApprovalStatus status,
        String policyReason,
        BigDecimal amount,
        String currency,
        LocalDate businessDate,
        LocalDateTime requestedAt,
        LocalDateTime decidedAt,
        String decisionReason,
        String reference) {

    static final String COLUMNS = """
            approval_id, operation, request_summary as "SUMMARY", channel, origin_branch, maker, checker, approval_status as status,
            policy_reason, amount, currency, business_date, requested_at, decided_at, decision_reason, reference
            """;
}
