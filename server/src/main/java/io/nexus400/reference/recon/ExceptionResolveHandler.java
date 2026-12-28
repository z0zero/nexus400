package io.nexus400.reference.recon;

import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import org.springframework.stereotype.Component;

/** Records that a person has looked at an exception. It never corrects the cause; that takes a command of its own. */
@Component
class ExceptionResolveHandler implements CommandHandler<ExceptionResolveHandler.Payload> {

    record Payload(String exceptionId, String note) {
    }

    private final ExceptionStore exceptions;

    ExceptionResolveHandler(ExceptionStore exceptions) {
        this.exceptions = exceptions;
    }

    @Override
    public Operation operation() {
        return Operation.EXCEPTION_RESOLVE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        if (!exceptions.lockOpen(payload.exceptionId())) {
            throw NxException.onField(ErrorCode.EXCEPTION_NOT_OPEN, "exceptionId");
        }
        return Prepared.direct(() -> {
            exceptions.resolveOne(payload.exceptionId(), context.maker().userId(), payload.note());
            return Effect.completed();
        });
    }
}
