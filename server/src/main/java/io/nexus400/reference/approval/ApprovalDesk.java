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
import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Component;
import tools.jackson.databind.node.ObjectNode;

/** The approval policy: when a second person is needed and who that may be. */
@Component
class ApprovalDesk implements ApprovalGate {

    /** Whoever may not decide on a request has to choose another one, whatever the reason is. */
    private static final String FIELD = "approvalId";

    private final Catalog catalog;
    private final ApprovalStore store;

    ApprovalDesk(Catalog catalog, ApprovalStore store) {
        this.catalog = catalog;
        this.store = store;
    }

    @Override
    public Optional<String> park(CommandContext context, OperationDefinition definition, ApprovalTerms terms, ObjectNode payload) {
        if (!needsSecondPerson(definition, context.maker(), terms)) {
            return Optional.empty();
        }
        List<String> approvers = terms.approverRoles() == null ? catalog.approverRoles(definition.code()) : terms.approverRoles();
        return Optional.of(store.insert(context, definition.approval(), terms, approvers, payload));
    }

    private boolean needsSecondPerson(OperationDefinition definition, UserContext maker, ApprovalTerms terms) {
        return switch (definition.approval()) {
            case NEVER -> false;
            case ALWAYS -> true;
            case OVER_AUTHORITY -> exceedsAuthority(terms.amount(), terms.currency(), maker);
            case TILL_DIFFERENCE -> terms.overTillAuthority();
        };
    }

    private boolean exceedsAuthority(BigDecimal amount, String currency, UserContext user) {
        return amount.compareTo(catalog.authority(user.role(), currency)) > 0;
    }

    /** Locks a pending request that this checker may decide, checking in contract order. */
    ApprovalRequest claim(String approvalId, UserContext checker) {
        ApprovalRequest request = store.lock(approvalId)
                .orElseThrow(() -> NxException.onField(ErrorCode.APPROVAL_NOT_FOUND, FIELD));
        if (request.status() != Status.PENDING) {
            throw new NxException(ErrorCode.APPROVAL_NOT_PENDING, FIELD, "Status is " + request.status() + ".");
        }
        if (request.maker().equals(checker.userId()) || checker.userId().equals(request.barredChecker())) {
            throw NxException.onField(ErrorCode.SELF_APPROVAL_FORBIDDEN, FIELD);
        }
        if (!request.approvers().contains(checker.role().code())) {
            throw new NxException(ErrorCode.AUTHORITY_INSUFFICIENT, FIELD,
                    checker.role().code() + " does not decide this " + request.operation() + ".");
        }
        if (!checker.mayActFor(request.originBranch())) {
            throw new NxException(ErrorCode.BRANCH_SCOPE, FIELD, "Origin branch is " + request.originBranch() + ".");
        }
        return request;
    }

    /** @param amount null when the operation has no amount to compare */
    void requireAuthority(BigDecimal amount, String currency, UserContext checker) {
        if (amount != null && exceedsAuthority(amount, currency, checker)) {
            throw new NxException(ErrorCode.AUTHORITY_INSUFFICIENT, FIELD, "The amount is " + Money.text(amount) + " " + currency + ".");
        }
    }

    void approved(ApprovalRequest request, UserContext checker, String reference) {
        store.decide(request.approvalId(), Status.APPROVED, checker.userId(), null, reference);
    }

    void rejected(ApprovalRequest request, UserContext checker, String reason) {
        store.decide(request.approvalId(), Status.REJECTED, checker.userId(), reason, null);
    }
}
