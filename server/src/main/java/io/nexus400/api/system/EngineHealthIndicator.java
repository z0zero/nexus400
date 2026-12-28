package io.nexus400.api.system;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.EngineInfo;
import org.springframework.boot.health.contributor.AbstractHealthIndicator;
import org.springframework.boot.health.contributor.Health;
import org.springframework.stereotype.Component;

/** The server is healthy only while its one engine can take commands. The indicator is part of the readiness group. */
@Component("engineHealthIndicator")
class EngineHealthIndicator extends AbstractHealthIndicator {

    private final BankingEngine engine;

    EngineHealthIndicator(BankingEngine engine) {
        super("The engine did not answer.");
        this.engine = engine;
    }

    @Override
    protected void doHealthCheck(Health.Builder builder) {
        EngineInfo info = engine.info();
        builder.status(info.available() ? "UP" : "DOWN").withDetail("mode", info.mode());
        if (info.detail() != null) {
            builder.withDetail("reason", info.detail());
        }
    }
}
