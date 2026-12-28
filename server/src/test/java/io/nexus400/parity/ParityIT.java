package io.nexus400.parity;

import static org.assertj.core.api.Assertions.assertThat;

import com.networknt.schema.InputFormat;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.SpecificationVersion;
import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.contract.ContractFiles;
import io.nexus400.parity.ParityCheck.Outcome;
import io.nexus400.parity.ParityCheck.Verdict;
import io.nexus400.support.SandboxTest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Stream;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.TestFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.AutowireCapableBeanFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Runs every scenario on the reference engine. Scenarios with operations that have no handler yet are reported as skipped. */
@SandboxTest
class ParityIT {

    private static final Path OUTPUT = Path.of("target", "parity", "reference");

    @Autowired
    private BankingEngine engine;
    @Autowired
    private JsonMapper mapper;
    @Autowired
    private AutowireCapableBeanFactory beans;

    private final Schema schema = SchemaRegistry.withDefaultDialect(SpecificationVersion.DRAFT_2020_12)
            .getSchema(ContractFiles.read("schema/normalised-state.schema.json", JsonNode.class).toString());

    @TestFactory
    Stream<DynamicTest> theReferenceEngineMatchesTheExpectedDocuments() {
        ParityCheck check = new ParityCheck(engine, beans.createBean(ScenarioRunner.class), mapper);
        return ScenarioFiles.scenarios().stream()
                .map(scenario -> DynamicTest.dynamicTest(scenario.id(), () -> verify(check.check(scenario))));
    }

    private void verify(Outcome outcome) throws Exception {
        Assumptions.assumeTrue(outcome.verdict() != Verdict.PENDING, outcome.details()::toString);

        String document = mapper.writerWithDefaultPrettyPrinter().writeValueAsString(outcome.document());
        Files.createDirectories(OUTPUT);
        Files.writeString(OUTPUT.resolve(outcome.scenario() + ".json"), document);

        assertThat(schema.validate(document, InputFormat.JSON)).isEmpty();
        assertThat(outcome.details()).isEmpty();
        assertThat(outcome.verdict()).isEqualTo(Verdict.MATCH);
    }
}
