package io.nexus400.parity;

import static org.assertj.core.api.Assertions.assertThat;

import com.networknt.schema.InputFormat;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.SpecificationVersion;
import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.Operation;
import io.nexus400.core.contract.ContractFiles;
import io.nexus400.support.SandboxTest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Stream;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.TestFactory;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Runs every scenario on the reference engine. Scenarios with operations that have no handler yet are reported as skipped. */
@SandboxTest
class ParityIT {

    private static final Path OUTPUT = Path.of("target", "parity", "reference");

    @Autowired
    private ScenarioRunner runner;
    @Autowired
    private BankingEngine engine;
    @Autowired
    private JsonMapper mapper;

    private final Schema schema = SchemaRegistry.withDefaultDialect(SpecificationVersion.DRAFT_2020_12)
            .getSchema(ContractFiles.read("schema/normalised-state.schema.json", JsonNode.class).toString());

    @TestFactory
    Stream<DynamicTest> theReferenceEngineMatchesTheExpectedDocuments() {
        return ScenarioFiles.scenarios().stream().map(scenario -> DynamicTest.dynamicTest(scenario.id(), () -> verify(scenario)));
    }

    private void verify(Scenario scenario) throws Exception {
        Set<Operation> missing = new TreeSet<>(scenario.operations());
        missing.removeAll(engine.info().operations());
        Assumptions.assumeTrue(missing.isEmpty(), () -> "No handler for " + missing);

        ScenarioRunner.Run run = runner.run(scenario);
        JsonNode document = mapper.valueToTree(run.document());
        Files.createDirectories(OUTPUT);
        Files.writeString(OUTPUT.resolve(scenario.id() + ".json"), document.toPrettyString());

        assertThat(schema.validate(document.toString(), InputFormat.JSON)).isEmpty();
        assertThat(run.problems()).isEmpty();
        assertThat(DocumentDiff.between(ScenarioFiles.expected(scenario.id()), document)).isEmpty();
    }
}
