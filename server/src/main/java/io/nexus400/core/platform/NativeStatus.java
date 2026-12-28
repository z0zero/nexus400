package io.nexus400.core.platform;

import io.nexus400.core.command.Operation;
import java.time.OffsetDateTime;
import java.util.List;

/** State of the IBM i service. It never holds host names or credentials. */
public record NativeStatus(State state, String osRelease, String serviceVersion, List<Operation> missingOperations,
        OffsetDateTime checkedAt, String detail) {

    public enum State { NOT_CONFIGURED, AVAILABLE, INCOMPLETE, UNREACHABLE }

    public static NativeStatus notConfigured(String detail) {
        return new NativeStatus(State.NOT_CONFIGURED, null, null, List.of(), null, detail);
    }
}
