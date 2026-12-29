package io.nexus400.reference.approval;

import io.nexus400.core.command.Operation;
import java.math.BigDecimal;
import java.util.List;

/**
 * A stored request with what is needed to decide and execute it.
 *
 * @param approverRoles comma-separated roles that may decide
 * @param barredChecker a person besides the maker who may not decide, or null
 * @param tillId the till session the request belongs to, or null
 */
record ApprovalRequest(String approvalId, Operation operation, String channel, String originBranch, String maker, Status status,
        BigDecimal amount, String currency, String payload, String requestKey, String approverRoles, String barredChecker,
        String tillId) {

    enum Status { PENDING, APPROVED, REJECTED, EXPIRED }

    List<String> approvers() {
        return List.of(approverRoles.split(","));
    }
}
