package io.nexus400.reference.customer;

import io.nexus400.core.command.Operation;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.numbering.NumberSeries;
import org.springframework.stereotype.Component;

@Component
class CifCreateHandler implements CommandHandler<CifCreateHandler.Payload> {

    record Payload(String name, String type, String branch, String riskRating, String email, String phone) {
    }

    private final CustomerStore customers;
    private final NumberSeries numbers;

    CifCreateHandler(CustomerStore customers, NumberSeries numbers) {
        this.customers = customers;
        this.numbers = numbers;
    }

    @Override
    public Operation operation() {
        return Operation.CIF_CREATE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        context.requireOwnBranch(payload.branch(), "branch");
        return Prepared.direct(() -> {
            String cifNo = numbers.nextCifNo(payload.branch());
            customers.insert(cifNo, payload, context.businessDate());
            return Effect.completed().with("cifNo", cifNo);
        });
    }
}
