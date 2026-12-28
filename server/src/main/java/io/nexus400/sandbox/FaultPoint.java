package io.nexus400.sandbox;

/** Places where the sandbox can break the engine on purpose. */
public enum FaultPoint {
    /** The debit side of a journal is written, the credit side is not. */
    AFTER_DEBIT,
    /** Everything is written, nothing is committed. */
    BEFORE_COMMIT,
    /** The outgoing journal is committed, the payment rail has not been called. */
    AFTER_OUTGOING_COMMIT
}
