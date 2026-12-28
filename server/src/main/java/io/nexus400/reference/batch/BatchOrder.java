package io.nexus400.reference.batch;

import io.nexus400.core.catalog.BatchKind;
import java.time.LocalDate;

/** Which batch to run, for which business date and on whose behalf. */
record BatchOrder(BatchKind kind, LocalDate businessDate, String userId, String correlationId) {
}
