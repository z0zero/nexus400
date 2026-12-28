package io.nexus400.reference;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.Operation;
import io.nexus400.support.SandboxTest;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.EnumSet;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/** Lists the operations the reference engine does not support yet in target/missing-handlers.txt. */
@SandboxTest
class MissingHandlersIT {

    @Autowired
    private BankingEngine engine;

    @Test
    void listOperationsWithoutHandler() throws IOException {
        Set<Operation> missing = EnumSet.allOf(Operation.class);
        missing.removeAll(engine.info().operations());
        Files.write(Path.of("target", "missing-handlers.txt"), missing.stream().map(Enum::name).toList());

        assertThat(engine.info().operations()).contains(Operation.TRANSFER_INTERNAL, Operation.REVERSAL, Operation.APPROVE,
                Operation.REJECT, Operation.RECONCILE, Operation.TILL_OPEN, Operation.TILL_CLOSE, Operation.CASH_DEPOSIT,
                Operation.CASH_WITHDRAWAL);
    }
}
