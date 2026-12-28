package io.nexus400.reference.engine;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.OperationDefinition;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.Fingerprint;
import io.nexus400.core.command.PayloadValidator;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;
import tools.jackson.databind.node.ObjectNode;

/** Checks 1 to 3 of the command contract: permission, request key, then channel and payload. */
@Component
class CommandIntake {

    private static final Pattern REQUEST_KEY = Pattern.compile("[A-Za-z0-9._:-]{8,64}");

    private final Catalog catalog;
    private final PayloadValidator validator;

    CommandIntake(Catalog catalog) {
        this.catalog = catalog;
        this.validator = new PayloadValidator(catalog);
    }

    AcceptedCommand accept(CommandRequest request) {
        OperationDefinition definition = catalog.operation(request.operation().name());
        if (!request.user().role().permits(definition.permission())) {
            throw new NxException(ErrorCode.FORBIDDEN, null, "Requires " + definition.permission() + ".");
        }
        if (request.requestKey() == null || !REQUEST_KEY.matcher(request.requestKey()).matches()) {
            throw new NxException(ErrorCode.IDEMPOTENCY_KEY_REQUIRED, "Idempotency-Key", "Use 8 to 64 characters of A-Z a-z 0-9 . _ : -");
        }
        if (request.channel() == null || !request.channel().fits(request.user())) {
            throw NxException.invalid("X-Nexus-Channel", "The channel does not fit role " + request.user().role().code() + ".");
        }
        ObjectNode payload = validator.canonical(request.operation(), request.payload());
        String fingerprint = Fingerprint.of(request.operation(), request.user(), request.channel(), payload);
        return new AcceptedCommand(request, definition, payload, fingerprint);
    }
}
