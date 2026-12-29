package io.nexus400.reference.transfer;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.ChannelLimits;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

@Component
class InternalTransferHandler implements CommandHandler<InternalTransferHandler.Payload> {

    record Payload(String fromAccountNo, String toAccountNo, BigDecimal amount, String narrative) {
    }

    private final Catalog catalog;
    private final AccountStore accounts;
    private final ChannelLimits limits;
    private final LedgerPoster ledger;

    InternalTransferHandler(Catalog catalog, AccountStore accounts, ChannelLimits limits, LedgerPoster ledger) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.limits = limits;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.TRANSFER_INTERNAL;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        AccountRules.Pair pair = AccountRules.pair(accounts.lock(payload.fromAccountNo(), payload.toAccountNo()),
                payload.fromAccountNo(), "fromAccountNo", payload.toAccountNo(), "toAccountNo");
        Currency currency = catalog.currency(pair.debit().currency());
        AccountRules.requireCurrency(pair.credit(), currency, "toAccountNo");
        AccountRules.requireScale(payload.amount(), currency, "amount");
        limits.check(context.channel(), operation(), context.businessDate(), pair.debit(), payload.amount());
        BigDecimal fee = catalog.fee(operation().name(), currency.code());
        AccountRules.requireFunds(pair.debit(), payload.amount().add(fee), "amount");

        String origin = context.originBranch(pair.debit().branch());
        String summary = "Transfer " + Money.text(payload.amount()) + " " + currency.code() + " from " + payload.fromAccountNo()
                + " to " + payload.toAccountNo();
        return new Prepared(new ApprovalTerms(origin, payload.amount(), currency.code(), summary), () -> {
            JournalDraft draft = ledger.draft("TRF").narrative(payload.narrative())
                    .debit(pair.debit(), payload.amount())
                    .credit(pair.credit(), payload.amount())
                    .fee(pair.debit(), fee);
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft));
        });
    }
}
