package io.nexus400.core.command;

/** What the active engine is. */
public record EngineInfo(ExecutionMode mode, String name, String version) {
}
