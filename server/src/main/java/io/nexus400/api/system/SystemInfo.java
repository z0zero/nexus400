package io.nexus400.api.system;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.platform.DatabaseInfo;
import io.nexus400.core.platform.NativeStatus;
import io.nexus400.core.platform.Release;

/** @param sandbox whether the sandbox endpoints are available */
record SystemInfo(ExecutionMode executionMode, Engine engine, DatabaseInfo database, @JsonProperty("native") NativeStatus nativeStatus,
        boolean sandbox, Release build) {

    record Engine(String name, String version) {
    }
}
