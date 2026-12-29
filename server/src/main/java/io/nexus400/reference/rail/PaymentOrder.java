package io.nexus400.reference.rail;

import java.math.BigDecimal;

/**
 * An outgoing payment.
 *
 * @param reference the outgoing journal (EXO)
 * @param settlementReference the journal that settled or reversed it, or null
 */
public record PaymentOrder(String orderId, String rail, String accountNo, String toAccountNo, String beneficiaryName,
        BigDecimal amount, Status status, String maker, String reference, String settlementReference) {

    /** Only SENT and IN_DOUBT keep money in outgoing clearing. */
    public enum Status { SENT, SETTLED, REJECTED, IN_DOUBT }
}
