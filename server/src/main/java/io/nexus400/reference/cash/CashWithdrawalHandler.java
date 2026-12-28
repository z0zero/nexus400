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
class CashWithdrawalHandler implements CommandHandler<CashPayload> {

    private final TillStore tills;
    private final AccountStore accounts;
    private final ChannelLimits limits;
    private final LedgerPoster ledger;
    private final Currency cash;

    CashWithdrawalHandler(TillStore tills, AccountStore accounts, ChannelLimits limits, LedgerPoster ledger, Catalog catalog) {
        this.tills = tills;
        this.accounts = accounts;
        this.limits = limits;
        this.ledger = ledger;
        this.cash = catalog.baseCurrency();
    }

    @Override
    public Operation operation() {
        return Operation.CASH_WITHDRAWAL;
    }

    @Override
    public Class<CashPayload> payloadType() {
        return CashPayload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, CashPayload payload) {
        Till till = tills.requireOpen(context);
        Account account = AccountRules.existing(accounts.lock(payload.accountNo()), payload.accountNo(), "accountNo");
        AccountRules.requireDebitable(account, "accountNo");
        AccountRules.requireCurrency(account, cash, "accountNo");
        AccountRules.requireScale(payload.amount(), cash, "amount");
        limits.check(context.channel(), operation(), context.businessDate(), account, payload.amount());
        AccountRules.requireFunds(account, payload.amount(), "amount");
        TillStore.requireCash(till, payload.amount(), "amount");

        String summary = "Cash withdrawal " + Money.text(payload.amount()) + " " + cash.code() + " from " + payload.accountNo();
        return new Prepared(new ApprovalTerms(till.branch(), payload.amount(), cash.code(), summary).inTill(till.tillId()), () -> {
            tills.move(till.tillId(), Money.ZERO, payload.amount());
            JournalDraft draft = ledger.draft("WDL").narrative(payload.narrative()).till(till.tillId())
                    .debit(account, payload.amount())
                    .creditGl(Gl.TELLER_CASH, till.branch(), cash.code(), payload.amount());
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(till.branch()), draft));
        });
    }
}
