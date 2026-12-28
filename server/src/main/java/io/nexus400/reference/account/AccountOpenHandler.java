package io.nexus400.reference.account;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Product;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import org.springframework.stereotype.Component;

@Component
class AccountOpenHandler implements CommandHandler<AccountOpenHandler.Payload> {

    record Payload(String cifNo, String productCode, String branch, String currency) {
    }

    private final Catalog catalog;
    private final AccountOpening accounts;

    AccountOpenHandler(Catalog catalog, AccountOpening accounts) {
        this.catalog = catalog;
        this.accounts = accounts;
    }

    @Override
    public Operation operation() {
        return Operation.ACCOUNT_OPEN;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        accounts.requireActiveCustomer(payload.cifNo(), "cifNo");
        if (!context.maker().mayActFor(payload.branch())) {
            throw NxException.onField(ErrorCode.BRANCH_SCOPE, "branch");
        }
        Product product = catalog.findProduct(payload.productCode())
                .filter(found -> found.kind().transactional() && found.currencies().contains(payload.currency()))
                .orElseThrow(() -> NxException.onField(ErrorCode.PRODUCT_NOT_ELIGIBLE, "productCode"));
        return Prepared.direct(() -> Effect.completed().with("accountNo",
                accounts.open(payload.cifNo(), payload.branch(), product, payload.currency(), context.businessDate())));
    }
}
