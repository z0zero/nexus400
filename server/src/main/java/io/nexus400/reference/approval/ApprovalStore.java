package io.nexus400.reference.approval;

import io.nexus400.reference.approval.ApprovalRequest.Status;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.node.ObjectNode;

@Repository
class ApprovalStore {

    private final JdbcClient jdbc;

    ApprovalStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    String insert(CommandContext context, ApprovalTerms terms, PolicyReason reason, ObjectNode payload) {
        return jdbc.sql("""
                        insert into approval (operation, channel, origin_branch, maker, policy_reason, amount, currency, payload, summary,
                                              request_key, correlation_id, business_date)
                        values (:operation, :channel, :originBranch, :maker, :reason, :amount, :currency, :payload, :summary,
                                :requestKey, :correlationId, :businessDate)
                        returning approval_id
                        """)
                .param("operation", context.operation().name())
                .param("channel", context.channel().code())
                .param("originBranch", terms.originBranch())
                .param("maker", context.maker().userId())
                .param("reason", reason.name())
                .param("amount", terms.amount())
                .param("currency", terms.currency())
                .param("payload", payload.toString())
                .param("summary", terms.summary())
                .param("requestKey", context.requestKey())
                .param("correlationId", context.correlationId())
                .param("businessDate", context.businessDate())
                .query(String.class)
                .single();
    }

    /** Locks the request, so that two checkers cannot decide it at the same time. */
    Optional<ApprovalRequest> lock(String approvalId) {
        return jdbc.sql("""
                        select approval_id, operation, channel, origin_branch, maker, status, amount, currency, payload, request_key
                        from approval
                        where approval_id = ?
                        for no key update
                        """)
                .param(approvalId)
                .query(ApprovalRequest.class)
                .optional();
    }

    /** The decision is dated to the start of the transaction, so that it precedes the journal it causes. */
    void decide(String approvalId, Status decision, String checker, String reason, String reference) {
        jdbc.sql("""
                        update approval
                        set status = :status, checker = :checker, decision_reason = :reason, reference = :reference,
                            decided_at = now()
                        where approval_id = :id
                        """)
                .param("status", decision.name())
                .param("checker", checker)
                .param("reason", reason)
                .param("reference", reference)
                .param("id", approvalId)
                .update();
    }

    int expirePending() {
        return jdbc.sql("update approval set status = 'EXPIRED', decided_at = now() where status = 'PENDING'").update();
    }
}
