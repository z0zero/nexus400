package io.nexus400.core.command;

import java.util.Set;

/**
 * What the active engine is and what it can do right now.
 *
 * @param detail reason when the engine is not available, otherwise null
 */
public record EngineInfo(ExecutionMode mode, String name, String version, boolean available, String detail,
        Set<Operation> operations) {
}
