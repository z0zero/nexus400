package io.nexus400.reference.recon;

import io.nexus400.core.command.Operation;
import io.nexus400.core.money.Money;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import org.springframework.stereotype.Component;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;

@Component
class ReconcileHandler implements CommandHandler<ReconcileHandler.Payload> {

    record Payload() {
    }

    private final Reconciliation reconciliation;

    ReconcileHandler(Reconciliation reconciliation) {
        this.reconciliation = reconciliation;
    }

    @Override
    public Operation operation() {
        return Operation.RECONCILE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        return Prepared.direct(() -> {
            Reconciliation.Run run = reconciliation.run(context.businessDate(), context.maker().userId());
            ArrayNode checks = JsonNodeFactory.instance.arrayNode();
            run.checks().forEach(check -> checks.addObject()
                    .put("check", check.code())
                    .put("result", check.result())
                    .put("difference", Money.text(check.difference())));
            return Effect.completed().with("checks", checks);
        });
    }
}
