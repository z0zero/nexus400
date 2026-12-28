package io.nexus400.core.command;

import tools.jackson.databind.JsonNode;

/**
 * One command as it arrived. Channel, request key and payload are unchecked and may be null; the engine refuses them
 * in the order the contract defines.
 */
public record CommandRequest(Operation operation, Channel channel, UserContext user, String requestKey, JsonNode payload,
        String correlationId) {
}
