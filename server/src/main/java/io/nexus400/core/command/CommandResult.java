package io.nexus400.core.command;

import java.time.LocalDate;
import java.util.Map;
import tools.jackson.databind.node.ObjectNode;

/**
 * Outcome of one command.
 *
 * @param businessDate null only when the engine could not be reached
 * @param attempts database attempts this request needed, at least one
 * @param result operation-specific identifiers or null
 */
public record CommandResult(
        CommandStatus status,
        Operation operation,
        String requestKey,
        String reference,
        String approvalId,
        LocalDate businessDate,
        ExecutionMode executionMode,
        boolean replayed,
        String correlationId,
        int attempts,
        CommandError error,
        ObjectNode result) {

    public static CommandResult refused(CommandRequest request, CommandStatus status, CommandError error, LocalDate businessDate,
            ExecutionMode mode, int attempts) {
        return new CommandResult(status, request.operation(), request.requestKey(), null, null, businessDate, mode, false,
                request.correlationId(), attempts, error, null);
    }

    /** The stored result as an answer to a repeated request. */
    public CommandResult replayedFor(String currentCorrelationId, int currentAttempts) {
        return new CommandResult(status, operation, requestKey, reference, approvalId, businessDate, executionMode, true,
                currentCorrelationId, currentAttempts, error, result);
    }

    /** The result after work that had to wait for the first commit. */
    public CommandResult withChanges(Map<String, String> changes, int totalAttempts) {
        ObjectNode changed = result.deepCopy();
        changes.forEach(changed::put);
        return new CommandResult(status, operation, requestKey, reference, approvalId, businessDate, executionMode, replayed,
                correlationId, totalAttempts, error, changed);
    }
}
