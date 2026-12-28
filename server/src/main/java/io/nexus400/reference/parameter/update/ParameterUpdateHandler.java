package io.nexus400.reference.parameter.update;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.ParameterDefinition;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.parameter.ParameterStore;
import io.nexus400.rules.ParameterValues;
import org.springframework.stereotype.Component;

/**
 * Changes a bank parameter once a second administrator agrees. Commands read parameters without a lock, so a change counts for
 * those that read it after the approval commits.
 */
@Component
class ParameterUpdateHandler implements CommandHandler<ParameterUpdateHandler.Payload> {

    record Payload(String key, String value, String reason) {
    }

    private final ParameterStore parameters;
    private final Catalog catalog;

    ParameterUpdateHandler(ParameterStore parameters, Catalog catalog) {
        this.parameters = parameters;
        this.catalog = catalog;
    }

    @Override
    public Operation operation() {
        return Operation.PARAMETER_UPDATE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        ParameterDefinition parameter = parameters.find(payload.key())
                .orElseThrow(() -> NxException.invalid("key", "There is no such parameter."));
        ParameterValues.require(parameter, payload.value(), catalog.baseCurrency(), catalog.maxCommandAmount());
        String summary = "Set " + payload.key() + " to " + payload.value();
        return new Prepared(ApprovalTerms.withoutAmount(context.originBranch(null), summary), () -> {
            parameters.change(payload.key(), payload.value(), context.maker().userId());
            return Effect.completed();
        });
    }
}
