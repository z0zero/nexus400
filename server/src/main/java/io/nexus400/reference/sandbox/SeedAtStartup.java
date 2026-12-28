package io.nexus400.reference.sandbox;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/** Fills an empty sandbox database before the server reports itself ready. */
@Component
@ConditionalOnBooleanProperty("nexus.sandbox.enabled")
@Order(0)
class SeedAtStartup implements ApplicationRunner {

    private final ReferenceSandbox sandbox;

    SeedAtStartup(ReferenceSandbox sandbox) {
        this.sandbox = sandbox;
    }

    @Override
    public void run(ApplicationArguments arguments) {
        sandbox.seedIfEmpty();
    }
}
