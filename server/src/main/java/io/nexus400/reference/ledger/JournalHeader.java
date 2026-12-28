package io.nexus400.reference.ledger;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.command.Channel;
import java.time.LocalDate;

/** Everything about a journal that does not depend on its lines. */
public record JournalHeader(LocalDate businessDate, String originBranch, Channel channel, String maker, String checker,
        String requestKey, String approvalId, String correlationId) {

    private static final String BATCH_MAKER = "BATCH";

    /** Journals the bank posts for itself. */
    public static JournalHeader batch(LocalDate businessDate, String correlationId) {
        return new JournalHeader(businessDate, Branch.HEAD_OFFICE, Channel.BATCH, BATCH_MAKER, null, null, null, correlationId);
    }
}
