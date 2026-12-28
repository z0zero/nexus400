package io.nexus400.reference.payment;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Rail;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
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
import io.nexus400.rules.Narrative;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/** Pays a merchant through the QRIS rail, which settles at once and has its own amount range. */
@Component
class QrisPaymentHandler implements CommandHandler<QrisPaymentHandler.Payload> {

    record Payload(String merchantId, String fromAccountNo, BigDecimal amount) {
    }

    private static final String RAIL = "QRIS";

    private final Catalog catalog;
    private final PayeeStore payees;
    private final AccountStore accounts;
    private final ChannelLimits limits;
    private final LedgerPoster ledger;

    QrisPaymentHandler(Catalog catalog, PayeeStore payees, AccountStore accounts, ChannelLimits limits, LedgerPoster ledger) {
        this.catalog = catalog;
        this.payees = payees;
        this.accounts = accounts;
        this.limits = limits;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.QRIS_PAYMENT;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Payee merchant = payees.requireMerchant(payload.merchantId(), "merchantId");
        Rail rail = catalog.rail(RAIL);
        Currency rupiah = catalog.baseCurrency();
        Account from = AccountRules.existing(accounts.lock(payload.fromAccountNo()), payload.fromAccountNo(), "fromAccountNo");
        AccountRules.requireDebitable(from, "fromAccountNo");
        AccountRules.requireCurrency(from, rupiah, "fromAccountNo");
        AccountRules.requireScale(payload.amount(), rupiah, "amount");
        requireInRange(payload.amount(), rail);
        limits.check(context.channel(), operation(), context.businessDate(), from, payload.amount());
        AccountRules.requireFunds(from, payload.amount(), "amount");

        String origin = context.originBranch(from.branch());
        return Prepared.direct(() -> {
            JournalDraft draft = ledger.draft("QRP").narrative(Narrative.of(merchant.code(), merchant.name()))
                    .debit(from, payload.amount())
                    .creditGl(Gl.QRIS_SETTLEMENT, Branch.HEAD_OFFICE, rupiah.code(), payload.amount());
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft));
        });
    }

    private static void requireInRange(BigDecimal amount, Rail rail) {
        if (amount.compareTo(rail.minAmount()) < 0 || amount.compareTo(rail.maxAmount()) > 0) {
            throw new NxException(ErrorCode.RAIL_AMOUNT_RANGE, "amount",
                    rail.name() + " takes " + Money.text(rail.minAmount()) + " to " + Money.text(rail.maxAmount()) + ".");
        }
    }
}
