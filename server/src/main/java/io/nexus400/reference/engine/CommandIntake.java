package io.nexus400.reference.engine;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.OperationDefinition;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.Fingerprint;
import io.nexus400.core.command.PayloadValidator;
import io.nexus400.core.command.RequestKey;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import org.springframework.stereotype.Component;
import tools.jackson.databind.node.ObjectNode;

/** Checks 1 to 3 of the command contract: permission, request key, then channel and payload. */
@Component
class CommandIntake {

    private final Catalog catalog;
    private final PayloadValidator validator;
    private final HandlerRegistry handlers;

    CommandIntake(Catalog catalog, HandlerRegistry handlers) {
        this.catalog = catalog;
        this.handlers = handlers;
        this.validator = new PayloadValidator(catalog);
    }

    AcceptedCommand accept(CommandRequest request) {
        OperationDefinition definition = catalog.operation(request.operation().name());
        if (!request.user().role().permits(definition.permission())) {
            throw new NxException(ErrorCode.FORBIDDEN, null, "Requires " + definition.permission() + ".");
        }
        if (RequestKey.wellFormed(request.requestKey()) == null) {
            throw new NxException(ErrorCode.IDEMPOTENCY_KEY_REQUIRED, "requestKey", "Use 8 to 64 characters of A-Z a-z 0-9 . _ : -");
        }
        if (request.channel() == null || !request.channel().fits(request.user(), definition)) {
            throw NxException.invalid("channel",
                    request.user().role().code() + " does not use " + definition.code() + " on this channel.");
        }
        ObjectNode payload = validator.canonical(request.operation(), request.payload());
        handlers.validate(request.operation(), payload);
        String fingerprint = Fingerprint.of(request.operation(), request.user(), request.channel(), payload);
        return new AcceptedCommand(request, definition, payload, fingerprint);
    }
}
