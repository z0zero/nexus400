package io.nexus400.reference.ledger;

import java.math.BigDecimal;

/**
 * One side of a journal.
 *
 * @param accountNo set only on lines of an account's control GL
 * @param fee true for a customer debit that is a fee and therefore does not consume channel limits
 */
public record JournalLine(String branch, String gl, String accountNo, String currency, Side side, BigDecimal amount, boolean fee) {

    /** Debit minus credit. */
    public BigDecimal signed() {
        return side == Side.D ? amount : amount.negate();
    }

    JournalLine swapped() {
        return new JournalLine(branch, gl, accountNo, currency, side.opposite(), amount, false);
    }
}
