package io.nexus400.parity;

import io.nexus400.parity.NormalisedState.Line;
import java.util.List;

/** A journal posted after the seed, before it gets its label. */
record PostedJournal(long journalNo, String reference, String txnCode, String businessDate, String originBranch, String narrative,
        String reversalOf, List<Line> lines) {

    /** Everything that makes two journals different, without their identity. */
    String content() {
        return String.join("|", businessDate, String.valueOf(lines), String.valueOf(narrative), originBranch, String.valueOf(reversalOf), txnCode);
    }

    NormalisedState.Journal labelled(JournalLabels labels) {
        return new NormalisedState.Journal(labels.of(reference), txnCode, businessDate, originBranch, narrative,
                reversalOf == null ? null : labels.orReference(reversalOf), lines);
    }
}
