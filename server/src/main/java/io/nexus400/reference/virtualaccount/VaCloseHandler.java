package io.nexus400.reference.virtualaccount;

import io.nexus400.core.command.Operation;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import org.springframework.stereotype.Component;

/** The virtual account names the account to lock, so it is read again once the lock is held. */
@Component
class VaCloseHandler implements CommandHandler<VaCloseHandler.Payload> {

    record Payload(String vaNo) {
    }

    private final AccountStore accounts;
    private final VirtualAccountStore virtualAccounts;

    VaCloseHandler(AccountStore accounts, VirtualAccountStore virtualAccounts) {
        this.accounts = accounts;
        this.virtualAccounts = virtualAccounts;
    }

    @Override
    public Operation operation() {
        return Operation.VA_CLOSE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        String accountNo = virtualAccounts.requireActive(payload.vaNo(), "vaNo").accountNo();
        Account account = AccountRules.existing(accounts.lock(accountNo), accountNo, "vaNo");
        virtualAccounts.requireActive(payload.vaNo(), "vaNo");
        context.requireBranch(account.branch(), "vaNo");
        return Prepared.direct(() -> {
            virtualAccounts.close(payload.vaNo());
            return Effect.completed().with("vaNo", payload.vaNo());
        });
    }
}
