package io.nexus400.reference.account;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/** Reserves money. Inactive and dormant accounts can be held, because a hold protects money rather than moving it. */
@Component
class HoldPlaceHandler implements CommandHandler<HoldPlaceHandler.Payload> {

    record Payload(String accountNo, BigDecimal amount, String reason) {
    }

    private final Catalog catalog;
    private final AccountStore accounts;
    private final HoldStore holds;

    HoldPlaceHandler(Catalog catalog, AccountStore accounts, HoldStore holds) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.holds = holds;
    }

    @Override
    public Operation operation() {
        return Operation.HOLD_PLACE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Account account = AccountRules.existing(accounts.lock(payload.accountNo()), payload.accountNo(), "accountNo");
        context.requireBranch(account.branch(), "accountNo");
        AccountRules.requireUnrestrictedDebit(account, "accountNo");
        AccountRules.requireScale(payload.amount(), catalog.currency(account.currency()), "amount");
        AccountRules.requireFunds(account, payload.amount(), "amount");
        return Prepared.direct(() -> Effect.completed().with("holdId",
                holds.place(account.accountNo(), payload.amount(), payload.reason(), context.maker().userId())));
    }
}
