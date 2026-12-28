package io.nexus400.reference.batch;

import io.nexus400.core.catalog.BatchKind;
import java.util.Collection;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;

/** The implementation of each step. A step without one stops the server at its start, not a business day half way through its close. */
@Component
class BatchSteps {

    private final Map<StepName, BatchStep> steps = new EnumMap<>(StepName.class);

    BatchSteps(Collection<BatchStep> discovered) {
        discovered.forEach(step -> {
            if (steps.put(step.name(), step) != null) {
                throw new IllegalStateException("Two implementations of batch step " + step.name());
            }
        });
        Set<StepName> missing = EnumSet.allOf(StepName.class);
        missing.removeAll(steps.keySet());
        if (!missing.isEmpty()) {
            throw new IllegalStateException("No implementation of the batch steps " + missing);
        }
    }

    /** All steps of the batch in the order they run. */
    List<BatchStep> of(BatchKind kind) {
        return StepName.of(kind).stream().map(steps::get).toList();
    }
}
