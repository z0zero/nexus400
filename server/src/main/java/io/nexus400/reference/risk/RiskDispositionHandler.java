package io.nexus400.reference.risk;

import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import org.springframework.stereotype.Component;

/** Clears or escalates a flag. The decision is final, and the flagged journal is not touched. */
@Component
class RiskDispositionHandler implements CommandHandler<RiskDispositionHandler.Payload> {

    record Payload(String flagId, String disposition, String note) {
    }

    private final RiskFlagStore flags;

    RiskDispositionHandler(RiskFlagStore flags) {
        this.flags = flags;
    }

    @Override
    public Operation operation() {
        return Operation.RISK_DISPOSITION;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        if (!flags.lockOpen(payload.flagId())) {
            throw NxException.onField(ErrorCode.RISK_FLAG_NOT_OPEN, "flagId");
        }
        return Prepared.direct(() -> {
            flags.dispose(payload.flagId(), payload.disposition(), context.maker().userId(), payload.note());
            return Effect.completed();
        });
    }
}
