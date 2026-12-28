package io.nexus400.reference;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.Operation;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.support.SandboxTest;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/** Lists what the reference engine does not support yet in target/missing-handlers.txt. */
@SandboxTest
class MissingHandlersIT {

    @Autowired
    private BankingEngine engine;
    @Autowired
    private List<BatchStep> steps;

    @Test
    void listOperationsAndBatchStepsWithoutImplementation() throws IOException {
        Set<Operation> operations = EnumSet.allOf(Operation.class);
        operations.removeAll(engine.info().operations());
        Set<StepName> missingSteps = EnumSet.allOf(StepName.class);
        steps.forEach(step -> missingSteps.remove(step.name()));

        List<String> report = new ArrayList<>(operations.stream().map(Enum::name).toList());
        missingSteps.forEach(step -> report.add("BATCH_RUN step " + step));
        Files.write(Path.of("target", "missing-handlers.txt"), report);

        assertThat(operations.contains(Operation.BATCH_RUN)).isEqualTo(!missingSteps.isEmpty());
        assertThat(engine.info().operations()).contains(Operation.TRANSFER_INTERNAL, Operation.REVERSAL, Operation.APPROVE,
                Operation.REJECT, Operation.RECONCILE, Operation.TILL_OPEN, Operation.TILL_CLOSE, Operation.CASH_DEPOSIT,
                Operation.CASH_WITHDRAWAL, Operation.ACCOUNT_OPEN);
    }
}
