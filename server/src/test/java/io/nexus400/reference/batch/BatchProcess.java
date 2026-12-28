package io.nexus400.reference.batch;

import io.nexus400.Nexus400Application;
import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.Operation;
import io.nexus400.core.identity.StaffDirectory;
import java.util.Map;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import tools.jackson.databind.json.JsonMapper;

/** A second server process that runs the end of day as soon as it is up, so that a test can kill it. */
final class BatchProcess {

    @TestConfiguration(proxyBeanMethods = false)
    static class EndOfDay {

        @Bean
        ApplicationRunner endOfDay(BankingEngine engine, StaffDirectory staff, JsonMapper mapper) {
            return arguments -> engine.execute(new CommandRequest(Operation.BATCH_RUN, Channel.TELLER,
                    staff.find("OPER01").orElseThrow().user(), "killed-process",
                    mapper.valueToTree(Map.of("kind", "EOD", "businessDate", "2026-01-30")), "killed-process"));
        }
    }

    private BatchProcess() {
    }

    public static void main(String[] arguments) {
        SpringApplication.from(Nexus400Application::main).with(EmptySteps.class, EndOfDay.class).run(arguments);
    }
}
