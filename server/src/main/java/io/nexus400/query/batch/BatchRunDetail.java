package io.nexus400.query.batch;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.time.LocalDateTime;
import java.util.List;

/** A run with all steps of its kind in order. */
public record BatchRunDetail(@JsonUnwrapped BatchRun run, List<Step> steps) {

    /** @param startedAt null while the step has not begun */
    public record Step(int stepNo, String step, String status, int itemCount, int journalCount, int attemptCount,
            LocalDateTime startedAt, LocalDateTime completedAt, String errorDetail) {

        @JsonProperty
        public Long durationMs() {
            return BatchRun.millisBetween(startedAt, completedAt);
        }
    }
}
