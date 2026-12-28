package io.nexus400.parity;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.EngineInfo;
import io.nexus400.core.command.Operation;
import java.util.ArrayList;
import java.util.List;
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

    private final BankingEngine engine;
    private final ScenarioRunner runner;
    private final JsonMapper mapper;

    ParityCheck(BankingEngine engine, ScenarioRunner runner, JsonMapper mapper) {
        this.engine = engine;
        this.runner = runner;
        this.mapper = mapper;
    }

    Outcome check(Scenario scenario) {
        EngineInfo info = engine.info();
        if (!info.available()) {
            return new Outcome(scenario.id(), Verdict.PENDING, List.of("Engine unavailable: " + info.detail()), null);
        }
        Set<Operation> missing = new TreeSet<>(scenario.operations());
        missing.removeAll(info.operations());
        if (!missing.isEmpty()) {
            return new Outcome(scenario.id(), Verdict.PENDING, List.of("Operations not implemented: " + missing), null);
        }
        ScenarioRunner.Run run = runner.run(scenario);
        List<String> differences = new ArrayList<>(run.problems());
        differences.addAll(DocumentDiff.between(ScenarioFiles.expected(scenario.id()), mapper.valueToTree(run.document())));
        return new Outcome(scenario.id(), differences.isEmpty() ? Verdict.MATCH : Verdict.DIFFERENT, differences, run.document());
    }
}
