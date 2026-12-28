package io.nexus400.parity;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.EngineInfo;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.parity.ParityCheck.Outcome;
import io.nexus400.parity.ParityCheck.Verdict;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.ExitCodeGenerator;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import tools.jackson.databind.json.JsonMapper;

/**
 * Runs all scenarios and writes one normalised document each plus a summary. The process ends with 0 only when every scenario
 * matches, with 1 when one differs and with 2 when none differs but some are pending.
 */
@Order(Ordered.LOWEST_PRECEDENCE)
class ParityRun implements ApplicationRunner, ExitCodeGenerator {

    record Summary(ExecutionMode provenance, String engine, String version, Instant finishedAt, List<Outcome> scenarios) {
    }

    private static final Logger LOG = LoggerFactory.getLogger(ParityRun.class);

    private final ParityCheck check;
    private final BankingEngine engine;
    private final JsonMapper mapper;
    private final Path directory;
    private int exitCode;

    ParityRun(ParityCheck check, BankingEngine engine, JsonMapper mapper,
            @Value("${" + ParityConfiguration.OUTPUT_DIRECTORY + "}") Path directory) {
        this.check = check;
        this.engine = engine;
        this.mapper = mapper;
        this.directory = directory;
    }

    @Override
    public void run(ApplicationArguments arguments) throws IOException {
        Files.createDirectories(directory);
        List<Outcome> outcomes = ScenarioFiles.scenarios().stream().map(check::check).toList();
        for (Outcome outcome : outcomes) {
            LOG.info("{} {} {}", outcome.verdict(), outcome.scenario(), outcome.details());
            if (outcome.document() != null) {
                write(outcome.scenario(), outcome.document());
            }
        }
        EngineInfo info = engine.info();
        write("summary", new Summary(info.mode(), info.name(), info.version(), Instant.now(), outcomes));
        exitCode = exitCode(outcomes);
    }

    private void write(String name, Object document) throws IOException {
        Files.writeString(directory.resolve(name + ".json"), mapper.writerWithDefaultPrettyPrinter().writeValueAsString(document) + "\n");
    }

    private static int exitCode(List<Outcome> outcomes) {
        List<Verdict> verdicts = outcomes.stream().map(Outcome::verdict).toList();
        if (verdicts.contains(Verdict.DIFFERENT)) {
            return 1;
        }
        return verdicts.contains(Verdict.PENDING) ? 2 : 0;
    }

    @Override
    public int getExitCode() {
        return exitCode;
    }
}
