package io.nexus400.query.journal;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import io.nexus400.query.risk.RiskFlag;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

/**
 * A journal with everything that explains it.
 *
 * @param orderId the payment order the journal belongs to, or null
 * @param reversible true when the code allows a reversal and none exists yet
 * @param events timeline in ascending order
 * @param riskFlags null for a reader who may not see them
 */
public record JournalDetail(
        @JsonUnwrapped JournalSummary journal,
        String requestKey,
        String approvalId,
        String correlationId,
        String orderId,
        boolean reversible,
        List<Line> lines,
        List<Event> events,
        List<RiskFlag> riskFlags) {

    public record Line(int lineNo, String branch, String gl, String glName, String accountNo, String currency, String drCr,
            BigDecimal amount, BigDecimal balanceAfter) {
    }

    /** @param reference identifier of the approval, order, flag or journal behind the event */
    public record Event(LocalDateTime at, EventType type, String user, String reference, String detail) {
    }

    /** In the order of cause and effect, which decides between events of the same time. */
    public enum EventType {
        REQUESTED, APPROVED, POSTED, RISK_FLAGGED, ORDER_SENT, ORDER_IN_DOUBT, REVERSED, ORDER_SETTLED, ORDER_REJECTED
    }
}
