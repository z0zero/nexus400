package io.nexus400.reference.cash;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.ChannelLimits;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import org.springframework.stereotype.Component;

@Component
class CashDepositHandler implements CommandHandler<CashPayload> {

    private final TillStore tills;
    private final AccountStore accounts;
    private final ChannelLimits limits;
    private final LedgerPoster ledger;
    private final Currency cash;

    CashDepositHandler(TillStore tills, AccountStore accounts, ChannelLimits limits, LedgerPoster ledger, Catalog catalog) {
        this.tills = tills;
        this.accounts = accounts;
        this.limits = limits;
        this.ledger = ledger;
        this.cash = catalog.baseCurrency();
    }

    @Override
    public Operation operation() {
        return Operation.CASH_DEPOSIT;
    }

    @Override
    public Class<CashPayload> payloadType() {
        return CashPayload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, CashPayload payload) {
        Till till = tills.requireOpen(context);
        Account account = AccountRules.existing(accounts.lock(payload.accountNo()), payload.accountNo(), "accountNo");
        AccountRules.requireCreditable(account, "accountNo");
        AccountRules.requireCurrency(account, cash, "accountNo");
        AccountRules.requireScale(payload.amount(), cash, "amount");
        limits.check(context.channel(), operation(), context.businessDate(), account, payload.amount());

        String summary = "Cash deposit " + Money.text(payload.amount()) + " " + cash.code() + " to " + payload.accountNo();
        return new Prepared(new ApprovalTerms(till.branch(), payload.amount(), cash.code(), summary).inTill(till.tillId()), () -> {
            tills.move(till.tillId(), payload.amount(), Money.ZERO);
            JournalDraft draft = ledger.draft("DEP").narrative(payload.narrative()).till(till.tillId())
                    .debitGl(Gl.TELLER_CASH, till.branch(), cash.code(), payload.amount())
                    .credit(account, payload.amount());
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(till.branch()), draft));
        });
    }
}
