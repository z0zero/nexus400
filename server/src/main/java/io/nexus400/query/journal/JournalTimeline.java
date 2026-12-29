package io.nexus400.query.journal;

import io.nexus400.query.journal.JournalDetail.Event;
import io.nexus400.query.journal.JournalDetail.EventType;
import io.nexus400.query.risk.RiskFlag;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Collects what happened before, with and after a journal from the views that recorded it. */
final class JournalTimeline {

    private record Approval(String maker, String checker, String status, LocalDateTime requestedAt, LocalDateTime decidedAt,
            String summary, String decisionReason) {
    }

    record Order(String orderId, String rail, String status, String settlementReference, LocalDateTime createdAt,
            LocalDateTime resolvedAt, String adapterMessage) {
    }

    private record Timeout(LocalDateTime openedAt, String detail) {
    }

    private final JdbcClient jdbc;
    private final List<Event> events = new ArrayList<>();

    JournalTimeline(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    List<Event> of(JournalSummary journal, String approvalId, Order order, List<RiskFlag> riskFlags, boolean nameRiskRules) {
        addApproval(approvalId);
        add(journal.postedAt(), EventType.POSTED, journal.maker(), journal.reference(), journal.narrative());
        riskFlags.forEach(flag -> add(flag.createdAt(), EventType.RISK_FLAGGED, null, flag.flagId(), nameRiskRules ? flag.rule() : null));
        if (order != null) {
            addOrder(order);
        }
        addReversal(journal.reversedBy());
        return events.stream().sorted(Comparator.comparing(Event::at).thenComparing(Event::type)).toList();
    }

    private void addApproval(String approvalId) {
        jdbc.sql("""
                        select maker, checker, approval_status as status, requested_at, decided_at, request_summary as "SUMMARY",
                               decision_reason
                        from v_approval where approval_id = ?
                        """)
                .param(approvalId)
                .query(Approval.class)
                .optional()
                .ifPresent(approval -> {
                    add(approval.requestedAt(), EventType.REQUESTED, approval.maker(), approvalId, approval.summary());
                    if ("APPROVED".equals(approval.status())) {
                        add(approval.decidedAt(), EventType.APPROVED, approval.checker(), approvalId, approval.decisionReason());
                    }
                });
    }

    private void addOrder(Order order) {
        add(order.createdAt(), EventType.ORDER_SENT, null, order.orderId(), order.rail());
        addDoubt(order);
        if ("SETTLED".equals(order.status())) {
            add(order.resolvedAt(), EventType.ORDER_SETTLED, resolver(order), order.orderId(), order.adapterMessage());
        } else if ("REJECTED".equals(order.status())) {
            add(order.resolvedAt(), EventType.ORDER_REJECTED, resolver(order), order.orderId(), order.adapterMessage());
        }
    }

    /** The status of an order forgets the doubt once it is resolved. The exception of the timeout does not. */
    private void addDoubt(Order order) {
        jdbc.sql("select opened_at, detail from v_exception where exception_type = 'RAIL_TIMEOUT' and source_ref = ?")
                .param(order.orderId())
                .query(Timeout.class)
                .optional()
                .ifPresent(timeout -> add(timeout.openedAt(), EventType.ORDER_IN_DOUBT, null, order.orderId(), timeout.detail()));
    }

    /**
     * Who approved the resolution of the order, or null when the rail answered. The journal that settled the order cannot tell the
     * two apart: after an answer of the rail it carries the checker of the transfer.
     */
    private String resolver(Order order) {
        return jdbc.sql("select checker from v_approval where operation = 'ORDER_RESOLVE' and reference = ?")
                .param(order.settlementReference())
                .query(String.class)
                .optional()
                .orElse(null);
    }

    private void addReversal(String reversedBy) {
        if (reversedBy != null) {
            jdbc.sql("select " + JournalSummary.COLUMNS + " from v_journal where reference = ?")
                    .param(reversedBy)
                    .query(JournalSummary.class)
                    .optional()
                    .ifPresent(reversal -> add(reversal.postedAt(), EventType.REVERSED, reversal.maker(), reversedBy,
                            reversal.narrative()));
        }
    }

    private void add(LocalDateTime at, EventType type, String user, String reference, String detail) {
        events.add(new Event(at, type, user, reference, detail));
    }
}
