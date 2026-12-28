package io.nexus400.reference.account;

import io.nexus400.core.command.Operation;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import org.springframework.stereotype.Component;

@Component
class AccountRestrictHandler implements CommandHandler<AccountRestrictHandler.Payload> {

    record Payload(String accountNo, String restriction, String reason) {
    }

    private final AccountStore accounts;

    AccountRestrictHandler(AccountStore accounts) {
        this.accounts = accounts;
    }

    @Override
    public Operation operation() {
        return Operation.ACCOUNT_RESTRICT;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Account account = AccountRules.existing(accounts.lock(payload.accountNo()), payload.accountNo(), "accountNo");
        context.requireBranch(account.branch(), "accountNo");
        AccountRules.requireOpenTransactional(account, "accountNo");
        String summary = "Restriction " + payload.restriction() + " for account " + account.accountNo() + ": " + payload.reason();
        return new Prepared(ApprovalTerms.withoutAmount(context.originBranch(null), summary), () -> {
            accounts.changeRestriction(account.accountNo(), payload.restriction());
            return Effect.completed();
        });
    }
}
