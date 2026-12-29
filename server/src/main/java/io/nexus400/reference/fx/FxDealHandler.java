package io.nexus400.reference.fx;

import io.nexus400.core.catalog.Catalog;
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
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.parameter.ParameterStore;
import io.nexus400.rules.FxRules;
import java.math.BigDecimal;
import java.time.LocalDate;
import org.springframework.stereotype.Component;

/** Exchanges money between a rupiah account and a foreign currency account. The bank takes the opposite position. */
@Component
class FxDealHandler implements CommandHandler<FxDealHandler.Payload> {

    record Payload(String fromAccountNo, String toAccountNo, BigDecimal foreignAmount) {
    }

    private static final String AMOUNT_FIELD = "foreignAmount";

    private final Catalog catalog;
    private final AccountStore accounts;
    private final FxRateStore rates;
    private final ParameterStore parameters;
    private final LedgerPoster ledger;

    FxDealHandler(Catalog catalog, AccountStore accounts, FxRateStore rates, ParameterStore parameters, LedgerPoster ledger) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.rates = rates;
        this.parameters = parameters;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.FX_DEAL;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        AccountRules.Pair pair = AccountRules.pair(accounts.lock(payload.fromAccountNo(), payload.toAccountNo()),
                payload.fromAccountNo(), "fromAccountNo", payload.toAccountNo(), "toAccountNo");
        Currency from = catalog.currency(pair.debit().currency());
        Currency to = catalog.currency(pair.credit().currency());
        if (from.base() == to.base()) {
            throw new NxException(ErrorCode.FX_PAIR_UNSUPPORTED, "toAccountNo", from.code() + " to " + to.code() + ".");
        }
        boolean customerSells = to.base();
        Currency foreign = customerSells ? from : to;
        Currency rupiah = customerSells ? to : from;
        AccountRules.requireScale(payload.foreignAmount(), foreign, AMOUNT_FIELD);
        FxRate quote = usableRate(foreign, context.businessDate());
        BigDecimal rate = customerSells ? quote.buy() : quote.sell();
        BigDecimal rupiahAmount = FxRules.rupiah(payload.foreignAmount(), rate, rupiah);
        AccountRules.requireFunds(pair.debit(), customerSells ? payload.foreignAmount() : rupiahAmount, AMOUNT_FIELD);

        String origin = context.originBranch(pair.debit().branch());
        String summary = "Customer " + (customerSells ? "sells " : "buys ") + Money.text(payload.foreignAmount()) + " " + foreign.code()
                + " at " + rate.toPlainString() + " for " + Money.text(rupiahAmount) + " " + rupiah.code() + ", from "
                + payload.fromAccountNo() + " to " + payload.toAccountNo();
        return new Prepared(new ApprovalTerms(origin, rupiahAmount, rupiah.code(), summary), () -> {
            JournalDraft draft = customerSells
                    ? purchase(pair, payload.foreignAmount(), rupiahAmount)
                    : sale(pair, payload.foreignAmount(), rupiahAmount);
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft))
                    .with("rate", rate.toPlainString())
                    .with("idrAmount", rupiahAmount);
        });
    }

    private FxRate usableRate(Currency foreign, LocalDate businessDate) {
        int maxAgeDays = parameters.integer("fx.rate.maxAgeDays");
        return rates.latest(foreign.code(), businessDate)
                .filter(rate -> FxRules.usable(rate.rateDate(), businessDate, maxAgeDays))
                .orElseThrow(() -> new NxException(ErrorCode.FX_RATE_UNAVAILABLE, null,
                        foreign.code() + " has no rate of the last " + maxAgeDays + " days."));
    }

    /** The bank buys the foreign currency. */
    private JournalDraft purchase(AccountRules.Pair pair, BigDecimal foreignAmount, BigDecimal rupiahAmount) {
        return ledger.draft("FXD")
                .debit(pair.debit(), foreignAmount)
                .creditGl(Gl.FX_POSITION, pair.debit().branch(), pair.debit().currency(), foreignAmount)
                .debitGl(Gl.FX_POSITION_RUPIAH, pair.credit().branch(), pair.credit().currency(), rupiahAmount)
                .credit(pair.credit(), rupiahAmount);
    }

    /** The bank sells the foreign currency. */
    private JournalDraft sale(AccountRules.Pair pair, BigDecimal foreignAmount, BigDecimal rupiahAmount) {
        return ledger.draft("FXD")
                .debit(pair.debit(), rupiahAmount)
                .creditGl(Gl.FX_POSITION_RUPIAH, pair.debit().branch(), pair.debit().currency(), rupiahAmount)
                .debitGl(Gl.FX_POSITION, pair.credit().branch(), pair.credit().currency(), foreignAmount)
                .credit(pair.credit(), foreignAmount);
    }
}
