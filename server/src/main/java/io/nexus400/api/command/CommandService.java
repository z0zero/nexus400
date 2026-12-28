package io.nexus400.api.command;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/** Hands commands to the active engine and records what became of them. Payloads are never logged. */
@Service
class CommandService {

    private static final Logger LOG = LoggerFactory.getLogger(CommandService.class);

    private final BankingEngine engine;
    private final CommandMetrics metrics;

    CommandService(BankingEngine engine, CommandMetrics metrics) {
        this.engine = engine;
        this.metrics = metrics;
    }

    CommandResult execute(CommandRequest request) {
        long started = System.nanoTime();
        CommandResult result = engine.execute(request);
        Duration duration = Duration.ofNanos(System.nanoTime() - started);
        metrics.record(result, duration);
        LOG.atInfo()
                .addKeyValue("operation", result.operation())
                .addKeyValue("status", result.status())
                .addKeyValue("errorCode", result.error() == null ? null : result.error().code())
                .addKeyValue("user", request.user().userId())
                .addKeyValue("reference", result.reference())
                .addKeyValue("replayed", result.replayed())
                .addKeyValue("attempts", result.attempts())
                .addKeyValue("durationMs", duration.toMillis())
                .log("Command {} ended as {}", result.operation(), result.status());
        return result;
    }
}
