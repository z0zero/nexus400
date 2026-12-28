package io.nexus400.reference.cash;

import java.math.BigDecimal;

/** Payload shared by deposit and withdrawal. */
record CashPayload(String accountNo, BigDecimal amount, String narrative) {
}
