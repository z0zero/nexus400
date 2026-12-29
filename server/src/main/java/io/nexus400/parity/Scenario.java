package io.nexus400.parity;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import io.nexus400.core.command.Operation;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SeedOverrides;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import tools.jackson.databind.JsonNode;

/** A file of contracts/fixtures/scenarios. */
@JsonIgnoreProperties({"title", "description", "tags", "seed"})
public record Scenario(String id, SeedOverrides seedOverrides, List<Step> steps, Anchors anchors) {

    public Scenario {
        seedOverrides = seedOverrides == null ? SeedOverrides.NONE : seedOverrides;
        anchors = anchors == null ? new Anchors(null, null, null) : anchors;
    }

    /**
     * @param repeat number of parallel commands, or null for a single one
     * @param fault breaks the command of this step only, or null
     */
    public record Step(String id, String actor, String channel, Operation operation, String requestKey, JsonNode payload,
            Integer repeat, boolean distinctKeys, FaultPoint fault, Expectation expect) {

        /** The request key of every command the step sends. */
        List<String> requestKeys() {
            if (repeat == null) {
                return Collections.singletonList(requestKey);
            }
            return Stream.iterate(1, number -> number + 1).limit(repeat)
                    .map(number -> distinctKeys ? requestKey + "-" + number : requestKey)
                    .toList();
        }
    }

    public record Expectation(String status, String error, boolean replayed, Map<String, Integer> counts) {
    }

    /** Values calculated by hand. */
    public record Anchors(Map<String, String> ledger, Map<String, String> gl, Integer journalCount) {

        public Anchors {
            ledger = ledger == null ? Map.of() : ledger;
            gl = gl == null ? Map.of() : gl;
        }
    }

    public Set<Operation> operations() {
        return steps.stream().map(Step::operation).collect(Collectors.toUnmodifiableSet());
    }
}
