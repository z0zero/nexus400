package io.nexus400.reference.engine;

import io.nexus400.core.catalog.OperationDefinition;
import java.util.Optional;
import tools.jackson.databind.node.ObjectNode;

/** Decides whether a prepared command needs a second person and, if it does, parks it. */
public interface ApprovalGate {

    /** Returns the identifier of the parked request, or empty when the command may post directly. */
    Optional<String> park(CommandContext context, OperationDefinition definition, ApprovalTerms terms, ObjectNode payload);
}
