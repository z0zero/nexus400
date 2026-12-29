package io.nexus400.core.command;

import java.util.Set;

/**
 * What the active engine can do right now.
 *
 * @param detail reason when the engine is not available, otherwise null
 */
public record EngineAvailability(boolean available, String detail, Set<Operation> operations) {
}
