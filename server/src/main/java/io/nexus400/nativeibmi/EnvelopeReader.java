package io.nexus400.nativeibmi;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.CommandError;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.command.RequestKey;
import io.nexus400.core.error.ErrorCode;
import java.time.LocalDate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** Turns the answer of NX_COMMAND into a result. An answer that contradicts itself or the request is refused, not repaired. */
@Component
class EnvelopeReader {

    static final class UnreadableEnvelopeException extends RuntimeException {

        private static final long serialVersionUID = 1L;

        private UnreadableEnvelopeException(String problem) {
            super(problem);
        }

        private UnreadableEnvelopeException(String problem, RuntimeException cause) {
            super(problem, cause);
        }
    }

    private static final int OK = 200;
    private static final int ACCEPTED = 202;

    private final JsonMapper mapper = new JsonMapper();
    private final Catalog catalog;

    EnvelopeReader(Catalog catalog) {
        this.catalog = catalog;
    }

    CommandResult read(CommandRequest request, CommandProcedure.Answer answer) {
        if (answer.document() == null || answer.httpStatus() == null) {
            throw new UnreadableEnvelopeException("The program ended without an answer");
        }
        CommandResult result;
        try {
            result = result(request, mapper.readTree(answer.document()));
        } catch (UnreadableEnvelopeException contradiction) {
            throw contradiction;
        } catch (RuntimeException malformed) {
            throw new UnreadableEnvelopeException("The answer is not a result envelope", malformed);
        }
        if (answer.httpStatus() != httpStatus(result)) {
            throw new UnreadableEnvelopeException("The HTTP status does not fit the envelope");
        }
        return result;
    }

    /** Request key and correlation come from the request. The program may leave a key out, but it may not name another one. */
    private static CommandResult result(CommandRequest request, JsonNode envelope) {
        requireSame("operation", request.operation().name(), text(envelope, "operation"));
        requireSame("execution mode", ExecutionMode.NATIVE.name(), text(envelope, "executionMode"));
        String requestKey = text(envelope, "requestKey");
        if (requestKey != null) {
            requireSame("request key", request.requestKey(), requestKey);
        }
        CommandStatus status = CommandStatus.valueOf(text(envelope, "status"));
        CommandError error = error(envelope.required("error"));
        if (status.stored() == (error != null)) {
            throw new UnreadableEnvelopeException("Status and error contradict each other");
        }
        String businessDate = text(envelope, "businessDate");
        return new CommandResult(status, request.operation(), RequestKey.wellFormed(request.requestKey()), text(envelope, "reference"),
                text(envelope, "approvalId"), businessDate == null ? null : LocalDate.parse(businessDate), ExecutionMode.NATIVE,
                envelope.required("replayed").booleanValue(), request.correlationId(), envelope.required("attempts").intValue(), error,
                envelope.required("result").isNull() ? null : (ObjectNode) envelope.required("result"));
    }

    private static CommandError error(JsonNode error) {
        return error.isNull() ? null
                : new CommandError(ErrorCode.valueOf(text(error, "symbol")), text(error, "field"), text(error, "detail"));
    }

    private static void requireSame(String what, String expected, String actual) {
        if (!expected.equals(actual)) {
            throw new UnreadableEnvelopeException("The answer is for another " + what);
        }
    }

    private static String text(JsonNode node, String member) {
        JsonNode value = node.required(member);
        return value.isNull() ? null : value.stringValue();
    }

    private int httpStatus(CommandResult result) {
        if (result.error() != null) {
            return catalog.error(result.error().code()).http();
        }
        return result.status() == CommandStatus.PENDING_APPROVAL ? ACCEPTED : OK;
    }
}
