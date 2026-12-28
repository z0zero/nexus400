package io.nexus400.reference.approval;

import io.nexus400.core.command.Operation;
import java.math.BigDecimal;

/** A stored request with what is needed to decide and execute it. */
record ApprovalRequest(String approvalId, Operation operation, String channel, String originBranch, String maker, Status status,
        BigDecimal amount, String currency, String payload, String requestKey) {

    enum Status { PENDING, APPROVED, REJECTED, EXPIRED }
}
