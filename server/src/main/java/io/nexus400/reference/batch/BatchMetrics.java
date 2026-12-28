package io.nexus400.reference.batch;

import io.micrometer.core.instrument.MeterRegistry;
import io.nexus400.core.catalog.BatchKind;
import java.time.Duration;
import org.springframework.stereotype.Component;

/** Counts and times the steps of batch runs. All three tags come from fixed lists. */
@Component
class BatchMetrics {

    private final MeterRegistry registry;

    BatchMetrics(MeterRegistry registry) {
        this.registry = registry;
    }

    void record(BatchKind kind, StepName step, StepOutcome outcome, long startedNanos) {
        registry.timer("nexus.batch.steps", "kind", kind.name(), "step", step.name(), "outcome", outcome.name())
                .record(Duration.ofNanos(System.nanoTime() - startedNanos));
    }
}
