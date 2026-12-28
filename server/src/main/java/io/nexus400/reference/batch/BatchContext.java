package io.nexus400.reference.batch;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.reference.ledger.JournalHeader;
import java.time.LocalDate;

/** @param businessDate the date the batch belongs to; for SOD the date it opens */
public record BatchContext(String runId, BatchKind kind, LocalDate businessDate, String correlationId) {

    public JournalHeader journalHeader() {
        return JournalHeader.batch(businessDate, correlationId);
    }
}
