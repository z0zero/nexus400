package io.nexus400.reference.approval;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.OperationDefinition;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import io.nexus400.reference.approval.ApprovalRequest.Status;
import io.nexus400.reference.engine.ApprovalGate;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import java.util.Optional;
import org.springframework.stereotype.Component;
import tools.jackson.databind.node.ObjectNode;

/** The approval policy: when a second person is needed and who that may be. */
@Component
class ApprovalDesk implements ApprovalGate {

    private final Catalog catalog;
    private final ApprovalStore store;

    ApprovalDesk(Catalog catalog, ApprovalStore store) {
        this.catalog = catalog;
        this.store = store;
    }

    @Override
    public Optional<String> park(CommandContext context, OperationDefinition definition, ApprovalTerms terms, ObjectNode payload) {
        return reasonToPark(definition, context.maker(), terms).map(reason -> store.insert(context, terms, reason, payload));
    }

    private Optional<PolicyReason> reasonToPark(OperationDefinition definition, UserContext maker, ApprovalTerms terms) {
        return switch (definition.approval()) {
            case NEVER -> Optional.empty();
            case ALWAYS -> Optional.of(PolicyReason.ALWAYS);
            case OVER_AUTHORITY -> terms.amount().compareTo(catalog.authority(maker.role(), terms.currency())) > 0
                    ? Optional.of(PolicyReason.OVER_AUTHORITY) : Optional.empty();
        };
    }

    /** Locks a pending request that this checker may decide, checking in contract order. */
    ApprovalRequest claim(String approvalId, UserContext checker) {
        ApprovalRequest request = store.lock(approvalId)
                .orElseThrow(() -> NxException.onField(ErrorCode.APPROVAL_NOT_FOUND, "approvalId"));
        if (request.status() != Status.PENDING) {
            throw new NxException(ErrorCode.APPROVAL_NOT_PENDING, "approvalId", "Status is " + request.status() + ".");
        }
        if (request.maker().equals(checker.userId())) {
            throw new NxException(ErrorCode.SELF_APPROVAL_FORBIDDEN);
        }
        if (!catalog.approverRoles(request.operation().name()).contains(checker.role().code())) {
            throw new NxException(ErrorCode.AUTHORITY_INSUFFICIENT, null,
                    checker.role().code() + " does not approve " + request.operation() + ".");
        }
        if (!checker.mayActFor(request.originBranch())) {
            throw new NxException(ErrorCode.BRANCH_SCOPE, null, "Origin branch is " + request.originBranch() + ".");
        }
        return request;
    }

    void requireAuthority(ApprovalRequest request, UserContext checker) {
        if (request.amount() != null && request.amount().compareTo(catalog.authority(checker.role(), request.currency())) > 0) {
            throw new NxException(ErrorCode.AUTHORITY_INSUFFICIENT, null,
                    "Request is " + Money.text(request.amount()) + " " + request.currency() + ".");
        }
    }

    void approved(ApprovalRequest request, UserContext checker, String reference) {
        store.decide(request.approvalId(), Status.APPROVED, checker.userId(), null, reference);
    }

    void rejected(ApprovalRequest request, UserContext checker, String reason) {
        store.decide(request.approvalId(), Status.REJECTED, checker.userId(), reason, null);
    }
}
