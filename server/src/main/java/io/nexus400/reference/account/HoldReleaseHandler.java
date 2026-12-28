package io.nexus400.reference.account;

import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import org.springframework.stereotype.Component;

/** Frees reserved money. The hold names the account to lock, so it is read again once the lock is held. */
@Component
class HoldReleaseHandler implements CommandHandler<HoldReleaseHandler.Payload> {

    record Payload(String holdId) {
    }

    private final AccountStore accounts;
    private final HoldStore holds;

    HoldReleaseHandler(AccountStore accounts, HoldStore holds) {
        this.accounts = accounts;
        this.holds = holds;
    }

    @Override
    public Operation operation() {
        return Operation.HOLD_RELEASE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        String accountNo = holds.findAccount(payload.holdId()).orElseThrow(HoldReleaseHandler::notFound);
        Account account = AccountRules.existing(accounts.lock(accountNo), accountNo, "holdId");
        if (holds.findAccount(payload.holdId()).isEmpty()) {
            throw notFound();
        }
        context.requireBranch(account.branch(), "holdId");
        String summary = "Release hold " + payload.holdId() + " on account " + accountNo;
        return new Prepared(ApprovalTerms.withoutAmount(context.originBranch(null), summary), () -> {
            holds.release(payload.holdId(), context.maker().userId());
            return Effect.completed().with("holdId", payload.holdId());
        });
    }

    private static NxException notFound() {
        return NxException.onField(ErrorCode.HOLD_NOT_FOUND, "holdId");
    }
}
