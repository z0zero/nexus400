package io.nexus400.parity;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.identity.StaffDirectory;
import io.nexus400.parity.NormalisedState.Counts;
import io.nexus400.parity.NormalisedState.Outcome;
import io.nexus400.parity.Scenario.Step;
import io.nexus400.sandbox.SandboxControl;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * Drives the active engine through a scenario and records the normalised outcome. It knows no engine by name.
 *
 * <p>A repeated step runs in parallel and reports counts. Each command counts once: STATUS:replayed for a replay,
 * STATUS:SYMBOL for a refusal, STATUS otherwise.
 */
class ScenarioRunner {

    /** Twice the minimum the contract asks for. */
    private static final int WORKERS = 32;

    private static final String CHECKING_USER = "OPER01";

    private final BankingEngine engine;
    private final ObjectProvider<SandboxControl> sandboxes;
    private final StaffDirectory staff;
    private final StateReader states;
    private final JsonMapper mapper;

    ScenarioRunner(BankingEngine engine, ObjectProvider<SandboxControl> sandboxes, StaffDirectory staff, StateReader states,
            JsonMapper mapper) {
        this.engine = engine;
        this.sandboxes = sandboxes;
        this.staff = staff;
        this.states = states;
        this.mapper = mapper;
    }

    /**
     * @param document what the engine did
     * @param problems differences from the expectations and hand-calculated anchors of the scenario
     */
    record Run(NormalisedState document, List<String> problems) {
    }

    /** What a step left behind: its answers and the date of the last audit record. */
    private record Answer(List<CommandResult> results, String auditDate) {
    }

    Run run(Scenario scenario) {
        SandboxControl sandbox = sandboxes.getIfAvailable();
        if (sandbox == null) {
            throw new IllegalStateException("Every scenario starts with a reset, and this server is not set up to reset its engine");
        }
        long lastSeeded = sandbox.reset(scenario.seedOverrides()).lastJournalNo();
        Placeholders placeholders = new Placeholders();
        List<Answer> answers = new ArrayList<>();
        List<JournalLabels.Group> repeated = new ArrayList<>();
        for (Step step : scenario.steps()) {
            long before = step.repeat() == null ? 0 : states.lastJournalNo();
            List<CommandResult> results = executeWithFault(sandbox, scenario.id(), step, placeholders.resolve(step.payload()));
            if (step.repeat() != null) {
                repeated.add(new JournalLabels.Group(before + 1, states.lastJournalNo()));
            }
            placeholders.remember(step.id(), mapper.valueToTree(results.getLast()));
            answers.add(new Answer(results, states.lastAuditDate()));
        }
        List<PostedJournal> journals = states.journalsAfter(lastSeeded);
        JournalLabels labels = JournalLabels.assign(journals, repeated);
        List<NormalisedState.Step> steps = new ArrayList<>();
        for (int index = 0; index < answers.size(); index++) {
            steps.add(describe(scenario.steps().get(index), answers.get(index), labels));
        }
        NormalisedState document = states.read(scenario.id(), steps, journals, labels);
        List<String> problems = new ArrayList<>(ScenarioChecks.problems(scenario, document));
        problems.addAll(reconciliationProblems(scenario.id()));
        return new Run(document, problems);
    }

    /** Disarms the fault afterwards, because a command that is refused early never reaches it. */
    private List<CommandResult> executeWithFault(SandboxControl sandbox, String scenarioId, Step step, JsonNode payload) {
        if (step.fault() == null) {
            return execute(scenarioId, step, payload);
        }
        sandbox.arm(step.fault(), 1);
        try {
            return execute(scenarioId, step, payload);
        } finally {
            sandbox.arm(step.fault(), 0);
        }
    }

    private List<CommandResult> execute(String scenarioId, Step step, JsonNode payload) {
        UserContext actor = staff.find(step.actor()).orElseThrow(() -> new IllegalStateException("Unknown actor " + step.actor())).user();
        Channel channel = Channel.find(step.channel()).orElseThrow();
        List<Callable<CommandResult>> commands = step.requestKeys().stream()
                .<Callable<CommandResult>>map(key -> () -> engine.execute(
                        new CommandRequest(step.operation(), channel, actor, key, payload, scenarioId)))
                .toList();
        try (ExecutorService workers = Executors.newFixedThreadPool(Math.min(WORKERS, commands.size()))) {
            List<CommandResult> results = new ArrayList<>();
            for (Future<CommandResult> future : workers.invokeAll(commands)) {
                results.add(future.get());
            }
            return results;
        } catch (InterruptedException interruption) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted in step " + step.id(), interruption);
        } catch (ExecutionException failure) {
            throw new IllegalStateException("The engine threw in step " + step.id(), failure);
        }
    }

    private static NormalisedState.Step describe(Step step, Answer answer, JournalLabels labels) {
        if (step.repeat() == null) {
            CommandResult result = answer.results().getFirst();
            return new Outcome(step.id(), result.status().name(), error(result), result.error() == null ? null : result.error().field(),
                    result.replayed(), Objects.toString(result.businessDate(), null), answer.auditDate(),
                    labels.of(result.reference()), fieldNames(result.result()));
        }
        Map<String, Integer> counts = new TreeMap<>();
        answer.results().forEach(result -> counts.merge(countKey(result), 1, Integer::sum));
        return new Counts(step.id(), counts);
    }

    /** Null without a result. An empty result is something else and stays visible as an empty list. */
    private static List<String> fieldNames(ObjectNode result) {
        return result == null ? null : result.propertyNames().stream().sorted().toList();
    }

    private static String countKey(CommandResult result) {
        if (result.replayed()) {
            return result.status() + ":replayed";
        }
        return result.error() == null ? result.status().name() : result.status() + ":" + error(result);
    }

    private static String error(CommandResult result) {
        return result.error() == null ? null : result.error().code().name();
    }

    /** Every scenario has to leave a bank that reconciles. This runs after the state was recorded. */
    private List<String> reconciliationProblems(String scenarioId) {
        UserContext user = staff.find(CHECKING_USER).orElseThrow().user();
        CommandResult result = engine.execute(new CommandRequest(Operation.RECONCILE, Channel.TELLER, user,
                "parity-check-" + scenarioId, JsonNodeFactory.instance.objectNode(), scenarioId));
        if (result.error() != null) {
            return List.of("reconciliation: " + error(result));
        }
        List<String> problems = new ArrayList<>();
        result.result().required("checks").forEach(check -> {
            if (!"PASS".equals(check.required("result").stringValue())) {
                problems.add("reconciliation: " + check);
            }
        });
        return problems;
    }
}
