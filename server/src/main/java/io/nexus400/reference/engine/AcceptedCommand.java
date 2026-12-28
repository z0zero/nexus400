package io.nexus400.reference.engine;

import io.nexus400.core.catalog.OperationDefinition;
import io.nexus400.core.command.CommandRequest;
import tools.jackson.databind.node.ObjectNode;

/** A request that passed the checks that need no database. */
record AcceptedCommand(CommandRequest request, OperationDefinition definition, ObjectNode payload, String fingerprint) {
}
