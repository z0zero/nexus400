package io.nexus400.reference.batch;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.util.Collection;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;

/** Finds the implementation of each step. */
@Component
class BatchSteps {

    private final Map<StepName, BatchStep> steps = new EnumMap<>(StepName.class);

    BatchSteps(Collection<BatchStep> discovered) {
        discovered.forEach(step -> {
            if (steps.put(step.name(), step) != null) {
                throw new IllegalStateException("Two implementations of batch step " + step.name());
            }
        });
    }

    List<StepName> missing() {
        return Stream.of(StepName.values()).filter(name -> !steps.containsKey(name)).toList();
    }

    /** All steps of the batch. A batch with a gap must not start, because the day could then not be opened again. */
    List<BatchStep> of(BatchKind kind) {
        List<StepName> plan = StepName.of(kind);
        List<StepName> gaps = missing().stream().filter(plan::contains).toList();
        if (!gaps.isEmpty()) {
            throw new NxException(ErrorCode.INTERNAL_ERROR, null, "Batch steps not implemented by the reference engine: " + gaps + ".");
        }
        return plan.stream().map(steps::get).toList();
    }
}
