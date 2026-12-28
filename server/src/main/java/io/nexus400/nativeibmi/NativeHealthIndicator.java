package io.nexus400.nativeibmi;

import io.nexus400.core.platform.NativeStatus;
import io.nexus400.core.platform.NativeStatus.State;
import org.springframework.boot.health.contributor.AbstractHealthIndicator;
import org.springframework.boot.health.contributor.Health;
import org.springframework.stereotype.Component;

/**
 * Shows the operator what the round trip through NX_PING brought back. An installation that lacks an operation is reported as down
 * here, while the engine keeps answering the operations it has.
 */
@Component("ibmiHealthIndicator")
class NativeHealthIndicator extends AbstractHealthIndicator {

    private final NativeService service;
    private final NativePlatform platform;

    NativeHealthIndicator(NativeService service, NativePlatform platform) {
        super("The service on the IBM i did not answer.");
        this.service = service;
        this.platform = platform;
    }

    @Override
    protected void doHealthCheck(Health.Builder builder) {
        ServiceState state = service.state();
        NativeStatus status = platform.nativeStatus();
        builder.status(status.state() == State.AVAILABLE ? "UP" : "DOWN").withDetail("state", status.state());
        detail(builder, "reason", status.detail());
        detail(builder, "buildId", state.buildId());
        detail(builder, "systemLevel", state.systemLevel());
        detail(builder, "businessDate", state.businessDate());
        detail(builder, "dayState", state.dayState());
        detail(builder, "checkedAt", state.checkedAt());
        if (!status.missingOperations().isEmpty()) {
            builder.withDetail("missingOperations", status.missingOperations());
        }
    }

    private static void detail(Health.Builder builder, String name, Object value) {
        if (value != null) {
            builder.withDetail(name, value);
        }
    }
}
