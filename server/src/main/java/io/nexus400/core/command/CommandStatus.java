package io.nexus400.core.command;

public enum CommandStatus {
    POSTED,
    PENDING_APPROVAL,
    COMPLETED,
    REJECTED,
    FAILED;

    /** Only these outcomes changed the bank, so only these are remembered for a repeated request key. */
    public boolean stored() {
        return this == POSTED || this == PENDING_APPROVAL || this == COMPLETED;
    }
}
