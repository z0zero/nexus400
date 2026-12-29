package io.nexus400.reference.payment;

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
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.virtualaccount.VirtualAccountStore;
import java.math.BigDecimal;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Pays the account behind a virtual account. The number names an account to lock, so it is read again once the lock is held. */
@Component
class VaPaymentHandler implements CommandHandler<VaPaymentHandler.Payload> {

    record Payload(String vaNo, String fromAccountNo, BigDecimal amount) {
    }

    private final Catalog catalog;
    private final VirtualAccountStore virtualAccounts;
    private final AccountStore accounts;
    private final ChannelLimits limits;
    private final LedgerPoster ledger;

    VaPaymentHandler(Catalog catalog, VirtualAccountStore virtualAccounts, AccountStore accounts, ChannelLimits limits,
            LedgerPoster ledger) {
        this.catalog = catalog;
        this.virtualAccounts = virtualAccounts;
        this.accounts = accounts;
        this.limits = limits;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.VA_PAYMENT;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        String targetNo = virtualAccounts.requireActive(payload.vaNo(), "vaNo").accountNo();
        Map<String, Account> locked = accounts.lock(payload.fromAccountNo(), targetNo);
        virtualAccounts.requireActive(payload.vaNo(), "vaNo");
        AccountRules.Pair pair = AccountRules.pair(locked, payload.fromAccountNo(), "fromAccountNo", targetNo, "vaNo");
        Currency currency = catalog.currency(pair.debit().currency());
        AccountRules.requireCurrency(pair.credit(), currency, "vaNo");
        AccountRules.requireScale(payload.amount(), currency, "amount");
        limits.check(context.channel(), operation(), context.businessDate(), pair.debit(), payload.amount());
        AccountRules.requireFunds(pair.debit(), payload.amount(), "amount");

        String origin = context.originBranch(pair.debit().branch());
        String summary = "Payment " + Money.text(payload.amount()) + " " + currency.code() + " from " + payload.fromAccountNo()
                + " to virtual account " + payload.vaNo();
        return new Prepared(new ApprovalTerms(origin, payload.amount(), currency.code(), summary), () -> {
            JournalDraft draft = ledger.draft("VAP").narrative(payload.vaNo())
                    .debit(pair.debit(), payload.amount())
                    .credit(pair.credit(), payload.amount());
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft));
        });
    }
}
