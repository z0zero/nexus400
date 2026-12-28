package io.nexus400.core.command;

/** Provenance of a result. A server only ever reports REFERENCE or NATIVE. */
public enum ExecutionMode {
    REFERENCE,
    NATIVE
}
