package io.nexus400.nativeibmi;

import io.nexus400.core.platform.NativeStatus.State;
import java.time.LocalDate;
import java.time.OffsetDateTime;

/**
 * What the last round trip through NX_PING showed.
 *
 * @param problem why the service cannot be used, or null
 * @param systemLevel version and release as the RPG program reads them, such as 7.5
 * @param osRelease the same as the driver learns it at sign-on, in the form V7R5M0
 */
record ServiceState(State state, String problem, String buildId, String systemLevel, String osRelease, LocalDate businessDate,
        String dayState, OffsetDateTime checkedAt) {

    static ServiceState unusable(State state, String problem, OffsetDateTime checkedAt) {
        return new ServiceState(state, problem, null, null, null, null, null, checkedAt);
    }

    boolean usable() {
        return problem == null;
    }
}
