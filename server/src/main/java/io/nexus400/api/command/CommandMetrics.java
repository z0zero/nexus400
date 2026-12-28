package io.nexus400.api.command;

import io.micrometer.core.instrument.MeterRegistry;
import io.nexus400.core.command.CommandResult;
import java.time.Duration;
import org.springframework.stereotype.Component;

/** Counts and times commands. Tags hold catalogue codes only, never identifiers of customers, accounts or requests. */
@Component
class CommandMetrics {

    private final MeterRegistry registry;

    CommandMetrics(MeterRegistry registry) {
        this.registry = registry;
    }

    void record(CommandResult result, Duration duration) {
        String operation = result.operation().name();
        registry.timer("nexus.commands", "operation", operation, "status", result.status().name()).record(duration);
        registry.counter("nexus.command.outcomes", "operation", operation, "outcome", outcome(result)).increment();
        registry.counter("nexus.command.retries", "operation", operation).increment(result.attempts() - 1.0);
        if (result.replayed()) {
            registry.counter("nexus.command.replays", "operation", operation).increment();
        }
    }

    /** The symbol of the error, or the status of a command without one. */
    private static String outcome(CommandResult result) {
        return result.error() == null ? result.status().name() : result.error().code().name();
    }
}
