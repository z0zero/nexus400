package io.nexus400.api.command;

import io.nexus400.api.error.ErrorDetail;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.command.Operation;
import java.time.LocalDate;
import tools.jackson.databind.node.ObjectNode;

/** Wire format of contracts/schema/command-result.schema.json. */
public record CommandEnvelope(CommandStatus status, Operation operation, String requestKey, String reference, String approvalId,
        LocalDate businessDate, ExecutionMode executionMode, boolean replayed, String correlationId, int attempts, ErrorDetail error,
        ObjectNode result) {

    static CommandEnvelope of(CommandResult result, ErrorDetail error) {
        return new CommandEnvelope(result.status(), result.operation(), result.requestKey(), result.reference(), result.approvalId(),
                result.businessDate(), result.executionMode(), result.replayed(), result.correlationId(), result.attempts(), error,
                result.result());
    }
}
