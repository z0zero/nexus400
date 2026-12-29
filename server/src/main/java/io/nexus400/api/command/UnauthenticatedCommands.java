package io.nexus400.api.command;

import io.nexus400.api.error.ErrorResponses;
import io.nexus400.api.web.Correlation;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.CommandError;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.command.Operation;
import io.nexus400.core.command.RequestKey;
import io.nexus400.core.error.ErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Locale;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** A command without a valid session never reaches the engine, but its caller still gets the envelope all commands use. */
@Component
public class UnauthenticatedCommands {

    private static final String PREFIX = "/api/v1/commands/";

    private final ExecutionMode mode;
    private final Catalog catalog;
    private final ErrorResponses errors;

    UnauthenticatedCommands(@Value("${nexus.engine}") ExecutionMode mode, Catalog catalog, ErrorResponses errors) {
        this.mode = mode;
        this.catalog = catalog;
        this.errors = errors;
    }

    /** Empty when the request is not aimed at an operation. */
    public Optional<CommandEnvelope> refuse(HttpServletRequest request, Locale locale) {
        String uri = request.getRequestURI();
        if (!uri.startsWith(PREFIX)) {
            return Optional.empty();
        }
        return catalog.findOperationByPath(uri.substring(PREFIX.length())).map(operation -> {
            CommandResult refused = new CommandResult(CommandStatus.REJECTED, Operation.valueOf(operation.code()),
                    RequestKey.wellFormed(request.getHeader("Idempotency-Key")), null, null, null, mode, false, Correlation.id(), 1,
                    new CommandError(ErrorCode.UNAUTHENTICATED, null, null), null);
            return CommandEnvelope.of(refused, errors.describe(refused.error(), locale));
        });
    }
}
