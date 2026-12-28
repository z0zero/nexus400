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

    /**
     * Takes the locks (till, accounts ascending, customer; request key and business day are held already), runs the
     * operation's checks in contract order and returns what would be posted. It must not change data: the request may still
     * be parked for approval.
     */
    Prepared prepare(CommandContext context, P payload);

    /** False while parts of the operation are missing. The engine then does not claim to support it. */
    default boolean complete() {
        return true;
    }
}
