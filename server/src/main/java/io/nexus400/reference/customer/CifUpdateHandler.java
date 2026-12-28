package io.nexus400.reference.customer;

import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import org.springframework.stereotype.Component;

@Component
class CifUpdateHandler implements CommandHandler<CifUpdateHandler.Payload> {

    record Payload(String cifNo, String name, String riskRating, String email, String phone, String status) {
    }

    private static final String INACTIVE = "INACTIVE";

    private final CustomerStore customers;

    CifUpdateHandler(CustomerStore customers) {
        this.customers = customers;
    }

    @Override
    public Operation operation() {
        return Operation.CIF_UPDATE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Customer customer = customers.lock(payload.cifNo()).orElseThrow(() -> NxException.onField(ErrorCode.CUSTOMER_NOT_FOUND, "cifNo"));
        context.requireOwnBranch(customer.branch(), "cifNo");
        if (INACTIVE.equals(payload.status()) && customers.hasOpenAccounts(payload.cifNo())) {
            throw NxException.onField(ErrorCode.CUSTOMER_HAS_ACCOUNTS, "status");
        }
        return Prepared.direct(() -> {
            customers.update(payload);
            return Effect.completed().with("cifNo", payload.cifNo());
        });
    }
}
