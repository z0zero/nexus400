package io.nexus400.reference.ledger;

import java.time.LocalDate;
import java.util.List;

/**
 * A journal read back from the ledger.
 *
 * @param tillId the till session a cash journal moved, otherwise null
 */
public record PostedJournal(long journalNo, String reference, String txnCode, LocalDate businessDate, String originBranch,
        String tillId, boolean reversed, List<JournalLine> lines) {
}
