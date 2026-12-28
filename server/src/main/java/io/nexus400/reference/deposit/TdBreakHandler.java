package io.nexus400.reference.deposit;

import io.nexus400.core.command.Operation;
import io.nexus400.core.money.Money;
import io.nexus400.reference.deposit.ActiveDeposits.ActiveDeposit;
import io.nexus400.reference.deposit.TermDeposit.Status;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.LedgerPoster;
import org.springframework.stereotype.Component;

/** Ends a deposit before maturity. The principal returns in full and the interest accrued so far is forfeited. */
@Component
class TdBreakHandler implements CommandHandler<TdBreakHandler.Payload> {

    record Payload(String accountNo, String reason) {
    }

    private final ActiveDeposits active;
    private final AccountStore accounts;
    private final TermDepositStore deposits;
    private final LedgerPoster ledger;

    TdBreakHandler(ActiveDeposits active, AccountStore accounts, TermDepositStore deposits, LedgerPoster ledger) {
        this.active = active;
        this.accounts = accounts;
        this.deposits = deposits;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.TD_BREAK;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        ActiveDeposit deposit = active.lock(context, payload.accountNo());
        String origin = context.originBranch(null);
        String summary = "Break deposit " + payload.accountNo() + " of " + Money.text(deposit.terms().principal()) + ": "
                + payload.reason();
        return new Prepared(ApprovalTerms.withoutAmount(origin, summary), () -> breakUp(context, origin, deposit, payload.reason()));
    }

    private Effect breakUp(CommandContext context, String origin, ActiveDeposit deposit, String reason) {
        Account account = deposit.account();
        Effect effect = Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), ledger.draft("TDB").narrative(reason)
                .debitGl(Gl.INTEREST_PAYABLE, account.branch(), account.currency(), account.accruedPosted())
                .creditGl(Gl.DEPOSIT_INTEREST_EXPENSE, account.branch(), account.currency(), account.accruedPosted())
                .debit(account, account.ledger())
                .credit(deposit.linked(), account.ledger())));
        accounts.close(account.accountNo(), context.businessDate());
        deposits.end(account.accountNo(), Status.BROKEN);
        return effect;
    }
}
