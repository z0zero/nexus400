package io.nexus400.parity;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.EngineAvailability;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import tools.jackson.databind.json.JsonMapper;

/** Decides for one scenario whether the active engine behaves as the contract expects. */
class ParityCheck {

    enum Verdict {
        MATCH,
        DIFFERENT,
        /** The engine is away or lacks an operation, so there is nothing to compare. It is never counted as a match. */
        PENDING
    }

    /**
     * @param details differences, or what the engine lacks
     * @param document null while the verdict is pending
     */
    record Outcome(String scenario, Verdict verdict, List<String> details, @JsonIgnore NormalisedState document) {
    }

    private static final Set<ErrorCode> NATIVE_REFUSALS = Set.of(ErrorCode.NATIVE_UNAVAILABLE, ErrorCode.NATIVE_OPERATION_UNSUPPORTED);

    private final BankingEngine engine;
    private final ScenarioRunner runner;
    private final JsonMapper mapper;

    ParityCheck(BankingEngine engine, ScenarioRunner runner, JsonMapper mapper) {
        this.engine = engine;
        this.runner = runner;
        this.mapper = mapper;
    }

    Outcome check(Scenario scenario) {
        Optional<String> gap = gap(scenario);
        if (gap.isPresent()) {
            return pending(scenario, gap.get());
        }
        ScenarioRunner.Run run;
        try {
            run = runner.run(scenario);
        } catch (RuntimeException failure) {
            return pending(scenario, gap(scenario).or(() -> nativeRefusal(failure)).orElseThrow(() -> failure));
        }
        // An engine on another machine can go away during the run, or say only then that it lacks an operation.
        gap = gap(scenario);
        if (gap.isPresent()) {
            return pending(scenario, gap.get());
        }
        List<String> differences = new ArrayList<>(run.problems());
        differences.addAll(DocumentDiff.between(ScenarioFiles.expected(scenario.id()), mapper.valueToTree(run.document())));
        return new Outcome(scenario.id(), differences.isEmpty() ? Verdict.MATCH : Verdict.DIFFERENT, differences, run.document());
    }

    private static Outcome pending(Scenario scenario, String reason) {
        return new Outcome(scenario.id(), Verdict.PENDING, List.of(reason), null);
    }

    /** The IBM i said no to something that is not a command: a query or the reset. */
    private static Optional<String> nativeRefusal(RuntimeException failure) {
        return failure instanceof NxException refusal && NATIVE_REFUSALS.contains(refusal.code())
                ? Optional.of(refusal.getMessage())
                : Optional.empty();
    }

    /** Why the engine cannot run the scenario right now. */
    private Optional<String> gap(Scenario scenario) {
        EngineAvailability now = engine.availability();
        if (!now.available()) {
            return Optional.of("Engine unavailable: " + now.detail());
        }
        Set<Operation> missing = new TreeSet<>(scenario.operations());
        missing.removeAll(now.operations());
        return missing.isEmpty() ? Optional.empty() : Optional.of("Operations not implemented: " + missing);
    }
}
