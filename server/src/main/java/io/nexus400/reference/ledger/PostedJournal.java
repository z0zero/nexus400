package io.nexus400.reference.ledger;

import java.util.List;

/**
 * A journal read back from the ledger.
 *
 * @param tillId the till session a cash journal moved, otherwise null
 */
public record PostedJournal(long journalNo, String reference, String txnCode, JournalHeader header, String tillId, boolean reversed,
        List<JournalLine> lines) {

    /** The lines that undo this journal, inter-branch lines included. */
    public List<JournalLine> mirrored() {
        return lines.stream().map(JournalLine::swapped).toList();
    }
}
