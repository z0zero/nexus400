package io.nexus400.reference.batch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

import io.nexus400.core.catalog.BatchKind;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/** A server that lacks a step must not start, because it could close a business day and never open the next one. */
class BatchStepsTest {

    private record Idle(StepName name) implements BatchStep {

        @Override
        public Tally run(BatchContext context, Part part) {
            return new Tally(0, 0);
        }
    }

    private static List<BatchStep> all() {
        return new ArrayList<>(Stream.of(StepName.values()).map(Idle::new).toList());
    }

    @Test
    void aBatchGetsItsStepsInTheOrderOfTheContract() {
        assertThat(new BatchSteps(all()).of(BatchKind.EOY)).extracting(BatchStep::name)
                .containsExactly(StepName.PRECHECK, StepName.PL_CLOSE, StepName.RECONCILE, StepName.GL_SNAPSHOT);
    }

    @Test
    void aMissingStepIsNamed() {
        List<BatchStep> steps = all();
        steps.removeIf(step -> step.name() == StepName.OPEN_DAY);
        assertThatIllegalStateException().isThrownBy(() -> new BatchSteps(steps)).withMessageContaining("[OPEN_DAY]");
    }

    @Test
    void twoImplementationsOfAStepAreRefused() {
        List<BatchStep> steps = all();
        steps.add(new Idle(StepName.DORMANCY));
        assertThatIllegalStateException().isThrownBy(() -> new BatchSteps(steps)).withMessageContaining("DORMANCY");
    }
}
