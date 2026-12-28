package io.nexus400.reference.rail;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.Rail;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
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
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.rail.PaymentOrderStore.NewOrder;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/** Debits the customer and hands the order to a rail. The debit is committed before the rail is called. */
@Component
class ExternalTransferHandler implements CommandHandler<ExternalTransferHandler.Payload> {

    record Payload(String rail, String fromAccountNo, String toBank, String toAccountNo, String beneficiaryName, BigDecimal amount) {
    }

    private final Catalog catalog;
    private final AccountStore accounts;
    private final ChannelLimits limits;
    private final LedgerPoster ledger;
    private final PaymentOrderStore orders;
    private final RailDelivery delivery;

    ExternalTransferHandler(Catalog catalog, AccountStore accounts, ChannelLimits limits, LedgerPoster ledger,
            PaymentOrderStore orders, RailDelivery delivery) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.limits = limits;
        this.ledger = ledger;
        this.orders = orders;
        this.delivery = delivery;
    }

    @Override
    public Operation operation() {
        return Operation.EXTERNAL_TRANSFER;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Rail rail = catalog.rail(payload.rail());
        Currency rupiah = catalog.baseCurrency();
        Account from = AccountRules.existing(accounts.lock(payload.fromAccountNo()), payload.fromAccountNo(), "fromAccountNo");
        AccountRules.requireDebitable(from, "fromAccountNo");
        AccountRules.requireCurrency(from, rupiah, "fromAccountNo");
        AccountRules.requireScale(payload.amount(), rupiah, "amount");
        requireInRange(payload.amount(), rail);
        limits.check(context.channel(), operation(), context.businessDate(), from, payload.amount());
        AccountRules.requireFunds(from, payload.amount().add(rail.fee()), "amount");

        String origin = context.originBranch(from.branch());
        String summary = rail.name() + " transfer " + Money.text(payload.amount()) + " " + rupiah.code() + " from " + from.accountNo();
        return new Prepared(new ApprovalTerms(origin, payload.amount(), rupiah.code(), summary), () -> {
            Posting outgoing = ledger.post(context.journalHeader(origin), ledger.draft("EXO")
                    .debit(from, payload.amount())
                    .creditGl(Gl.OUTGOING_CLEARING, Branch.HEAD_OFFICE, rupiah.code(), payload.amount())
                    .fee(from, rail.fee())).orElseThrow();
            String orderId = orders.insert(new NewOrder(rail.code(), from.accountNo(), payload.toBank(), payload.toAccountNo(),
                    payload.beneficiaryName(), payload.amount(), rail.fee(), context.maker().userId()), outgoing);
            return Effect.posted(outgoing).with("orderId", orderId).with(RailDelivery.ORDER_STATUS, PaymentOrder.Status.SENT.name())
                    .then(delivery.of(orderId));
        });
    }

    private static void requireInRange(BigDecimal amount, Rail rail) {
        if (amount.compareTo(rail.minAmount()) < 0 || amount.compareTo(rail.maxAmount()) > 0) {
            throw new NxException(ErrorCode.RAIL_AMOUNT_RANGE, "amount",
                    rail.name() + " takes " + Money.text(rail.minAmount()) + " to " + Money.text(rail.maxAmount()) + ".");
        }
    }
}
