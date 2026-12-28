package io.nexus400.reference.engine;

import io.nexus400.core.command.Operation;

/**
 * Business rules of one operation. Register an implementation as a Spring component and the engine finds it.
 *
 * @param <P> payload record whose component names equal the field names in the operation catalogue
 */
public interface CommandHandler<P> {

    Operation operation();

    Class<P> payloadType();

    /** Rules on the shape of the payload that the operation catalogue cannot express. Runs before any database access. */
    default void validate(P payload) {
    }

    /** Runs first in the transaction, before the request key is locked. Only an operation that must not wait needs it. */
    default void admit() {
    }

    /**
     * Takes the locks (payment order, vault, till, accounts ascending, customer; request key, business day and approval are
     * held already), runs the operation's checks in contract order and returns what would be posted. It must not change data: the
     * request may still be parked for approval.
     */
    Prepared prepare(CommandContext context, P payload);

    /** False while parts of the operation are missing. The engine then does not claim to support it. */
    default boolean complete() {
        return true;
    }
}
