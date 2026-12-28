package io.nexus400.nativeibmi;

import io.nexus400.core.platform.DatabaseInfo;
import io.nexus400.core.platform.NativeStatus;
import io.nexus400.core.platform.Platform;
import org.springframework.stereotype.Component;

@Component
class NativePlatform implements Platform {

    @Override
    public DatabaseInfo database() {
        return new DatabaseInfo("Db2 for i", null);
    }

    @Override
    public NativeStatus nativeStatus() {
        return NativeStatus.notConfigured(NativeUnavailable.REASON);
    }
}
