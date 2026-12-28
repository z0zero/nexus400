package io.nexus400.reference.batch;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/** Lets a batch run although some of its steps have no implementation yet. Those steps do nothing. */
@TestConfiguration(proxyBeanMethods = false)
public class EmptySteps {

    private record EmptyStep(StepName name) implements BatchStep {

        @Override
        public Tally run(BatchContext context, Part part) {
            return new Tally(0, 0);
        }
    }

    @Bean
    @Primary
    BatchSteps completeSteps(ObjectProvider<BatchStep> implemented) {
        List<BatchStep> steps = new ArrayList<>(implemented.stream().toList());
        List<StepName> present = steps.stream().map(BatchStep::name).toList();
        Stream.of(StepName.values()).filter(name -> !present.contains(name)).forEach(name -> steps.add(new EmptyStep(name)));
        return new BatchSteps(steps);
    }
}
