package io.nexus400.reference.suspense;

import java.math.BigDecimal;

/**
 * Incoming money without a home, held in GL 2300.
 *
 * @param reference the journal that parked it
 */
public record SuspenseItem(String suspenseId, String rail, BigDecimal amount, String senderName, String reference) {
}
