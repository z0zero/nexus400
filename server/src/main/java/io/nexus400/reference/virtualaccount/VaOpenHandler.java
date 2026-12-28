package io.nexus400.reference.virtualaccount;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.numbering.NumberSeries;
import org.springframework.stereotype.Component;

@Component
class VaOpenHandler implements CommandHandler<VaOpenHandler.Payload> {

    record Payload(String accountNo, String name) {
    }

    private final Catalog catalog;
    private final AccountStore accounts;
    private final VirtualAccountStore virtualAccounts;
    private final NumberSeries numbers;

    VaOpenHandler(Catalog catalog, AccountStore accounts, VirtualAccountStore virtualAccounts, NumberSeries numbers) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.virtualAccounts = virtualAccounts;
        this.numbers = numbers;
    }

    @Override
    public Operation operation() {
        return Operation.VA_OPEN;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Account account = AccountRules.existing(accounts.lock(payload.accountNo()), payload.accountNo(), "accountNo");
        context.requireBranch(account.branch(), "accountNo");
        AccountRules.requireCreditable(account, "accountNo");
        AccountRules.requireCurrency(account, catalog.baseCurrency(), "accountNo");
        return Prepared.direct(() -> {
            String vaNo = numbers.nextVirtualAccountNo(account.branch());
            virtualAccounts.insert(new VirtualAccount(vaNo, payload.name(), account.accountNo()));
            return Effect.completed().with("vaNo", vaNo);
        });
    }
}
