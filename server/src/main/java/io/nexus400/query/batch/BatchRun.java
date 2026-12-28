package io.nexus400.query.batch;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.nexus400.core.catalog.BatchKind;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** @param completedAt null until the run is complete, and also while it waits for a restart after a failure */
public record BatchRun(String runId, BatchKind kind, LocalDate businessDate, String status, String startedBy, LocalDateTime startedAt,
        LocalDateTime completedAt, int attemptCount, String errorDetail) {

    static final String COLUMNS = "run_id, batch_kind as kind, business_date, run_status as status, started_by, started_at, completed_at,"
            + " attempt_count, error_detail";

    /** From the first start to the completion, waiting for a restart included. */
    @JsonProperty
    public Long durationMs() {
        return millisBetween(startedAt, completedAt);
    }

    static Long millisBetween(LocalDateTime start, LocalDateTime end) {
        return start == null || end == null ? null : Duration.between(start, end).toMillis();
    }
}
