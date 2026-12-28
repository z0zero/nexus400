package io.nexus400.parity;

import io.nexus400.core.contract.ContractFiles;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import tools.jackson.databind.JsonNode;

/** The packaged scenarios and the documents every engine has to match. */
public final class ScenarioFiles {

    private static final String SCENARIOS = "fixtures/scenarios/";
    private static final String EXPECTED = "fixtures/expected/";

    private ScenarioFiles() {
    }

    public static List<Scenario> scenarios() {
        try {
            return Arrays.stream(new PathMatchingResourcePatternResolver().getResources("classpath:contracts/" + SCENARIOS + "SC-*.json"))
                    .map(resource -> Objects.requireNonNull(resource.getFilename()))
                    .sorted()
                    .map(file -> ContractFiles.read(SCENARIOS + file, Scenario.class))
                    .toList();
        } catch (IOException failure) {
            throw new UncheckedIOException("Cannot list the scenarios", failure);
        }
    }

    public static JsonNode expected(String scenarioId) {
        return ContractFiles.read(EXPECTED + scenarioId + ".json", JsonNode.class);
    }
}
