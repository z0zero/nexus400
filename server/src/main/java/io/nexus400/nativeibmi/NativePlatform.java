package io.nexus400.nativeibmi;

import io.nexus400.core.command.Operation;
import io.nexus400.core.platform.DatabaseInfo;
import io.nexus400.core.platform.NativeStatus;
import io.nexus400.core.platform.NativeStatus.State;
import io.nexus400.core.platform.Platform;
import java.util.List;
import org.springframework.stereotype.Component;

@Component
class NativePlatform implements Platform {

    private final NativeService service;

    NativePlatform(NativeService service) {
        this.service = service;
    }

    @Override
    public DatabaseInfo database() {
        return new DatabaseInfo("Db2 for i", service.state().systemLevel());
    }

    @Override
    public NativeStatus nativeStatus() {
        ServiceState state = service.state();
        List<Operation> missing = service.missingOperations().stream().sorted().toList();
        if (state.usable() && !missing.isEmpty()) {
            return new NativeStatus(State.INCOMPLETE, state.osRelease(), state.buildId(), missing, state.checkedAt(),
                    "The installed build does not offer every operation.");
        }
        return new NativeStatus(state.state(), state.osRelease(), state.buildId(), missing, state.checkedAt(), state.problem());
    }
}
