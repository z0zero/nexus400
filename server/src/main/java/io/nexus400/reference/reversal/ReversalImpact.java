package io.nexus400.reference.reversal;

import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalLine;
import io.nexus400.reference.ledger.PostedJournal;
import io.nexus400.reference.ledger.Side;
import java.math.BigDecimal;
import java.util.Map;
import java.util.TreeMap;

/**
 * What undoing a journal does.
 *
 * @param accountChanges net change per customer account, ascending; negative means the account is debited
 * @param debitedBranch branch of the first account the reversal debits, or null when it debits none
 */
record ReversalImpact(Map<String, BigDecimal> accountChanges, String debitedBranch, BigDecimal cashIn, BigDecimal cashOut) {

    static ReversalImpact of(PostedJournal original) {
        Map<String, BigDecimal> changes = new TreeMap<>();
        original.lines().stream()
                .filter(line -> line.accountNo() != null)
                .forEach(line -> changes.merge(line.accountNo(), line.signed(), BigDecimal::add));
        String debitedBranch = original.lines().stream()
                .filter(line -> line.accountNo() != null && line.side() == Side.C)
                .map(JournalLine::branch)
                .findFirst()
                .orElse(null);
        return new ReversalImpact(changes, debitedBranch, tellerCash(original, Side.C), tellerCash(original, Side.D));
    }

    /** Cash the original paid out comes back in, and the other way round. */
    private static BigDecimal tellerCash(PostedJournal original, Side side) {
        return original.lines().stream()
                .filter(line -> Gl.TELLER_CASH.equals(line.gl()) && line.side() == side)
                .map(JournalLine::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }
}
