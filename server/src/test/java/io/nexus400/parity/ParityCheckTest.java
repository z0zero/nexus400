package io.nexus400.parity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.EngineInfo;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.parity.ParityCheck.Outcome;
import io.nexus400.parity.ParityCheck.Verdict;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import tools.jackson.databind.json.JsonMapper;

/** An engine that stops in the middle of a scenario has not failed a comparison, and it has not passed one either. */
class ParityCheckTest {

    private final BankingEngine engine = Mockito.mock(BankingEngine.class);
    private final ScenarioRunner runner = Mockito.mock(ScenarioRunner.class);
    private final ParityCheck check = new ParityCheck(engine, runner, new JsonMapper());
    private final Scenario scenario = ScenarioFiles.scenarios().getFirst();

    private static EngineInfo offering(Set<Operation> operations) {
        return new EngineInfo(ExecutionMode.NATIVE, "test", "1", true, null, operations);
    }

    private static EngineInfo away() {
        return new EngineInfo(ExecutionMode.NATIVE, "test", "1", false, "away", Set.of());
    }

    private static Set<Operation> all() {
        return EnumSet.allOf(Operation.class);
    }

    private void isPendingBecause(Outcome outcome, String reason) {
        assertThat(outcome.verdict()).isEqualTo(Verdict.PENDING);
        assertThat(outcome.details()).containsExactly(reason);
        assertThat(outcome.document()).isNull();
    }

    @Test
    void anEngineThatGoesAwayDuringTheRunLeavesTheScenarioPending() {
        Mockito.when(engine.info()).thenReturn(offering(all()), away());
        Mockito.when(runner.run(scenario)).thenThrow(new IllegalStateException("The first query after that failed"));
        isPendingBecause(check.check(scenario), "Engine unavailable: away");
    }

    @Test
    void anOperationFoundMissingDuringTheRunLeavesTheScenarioPending() {
        Operation first = scenario.operations().iterator().next();
        Set<Operation> others = all();
        others.remove(first);
        Mockito.when(engine.info()).thenReturn(offering(all()), offering(others));
        Mockito.when(runner.run(scenario)).thenReturn(new ScenarioRunner.Run(null, List.of("something differs")));
        isPendingBecause(check.check(scenario), "Operations not implemented: [" + first + "]");
    }

    @Test
    void aResetTheEngineCannotDoLeavesTheScenarioPending() {
        Mockito.when(engine.info()).thenReturn(offering(all()));
        Mockito.when(runner.run(scenario)).thenThrow(
                new NxException(ErrorCode.NATIVE_OPERATION_UNSUPPORTED, "seedOverrides", "Only the core seed."));
        isPendingBecause(check.check(scenario), "NATIVE_OPERATION_UNSUPPORTED: Only the core seed.");
    }

    @Test
    void aDefectIsNotHiddenAsPending() {
        Mockito.when(engine.info()).thenReturn(offering(all()));
        Mockito.when(runner.run(scenario)).thenThrow(new IllegalStateException("The engine threw in step 1"));
        assertThatThrownBy(() -> check.check(scenario)).hasMessage("The engine threw in step 1");
    }
}
