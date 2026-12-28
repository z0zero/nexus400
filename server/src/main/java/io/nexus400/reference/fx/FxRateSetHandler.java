package io.nexus400.reference.fx;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.rules.FxRules;
import java.math.BigDecimal;
import java.time.LocalDate;
import org.springframework.stereotype.Component;

/** Sets the rates of one currency and date. They apply to deals that read them after the approval. */
@Component
class FxRateSetHandler implements CommandHandler<FxRateSetHandler.Payload> {

    record Payload(String currency, LocalDate rateDate, String buy, String mid, String sell) {
    }

    private final Catalog catalog;
    private final FxRateStore rates;

    FxRateSetHandler(Catalog catalog, FxRateStore rates) {
        this.catalog = catalog;
        this.rates = rates;
    }

    @Override
    public Operation operation() {
        return Operation.FX_RATE_SET;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        if (catalog.findCurrency(payload.currency()).filter(currency -> !currency.base()).isEmpty()) {
            throw NxException.invalid("currency", "Expected a foreign currency of the catalogue.");
        }
        if (payload.rateDate().isAfter(context.businessDate())) {
            throw NxException.invalid("rateDate", "The business date is " + context.businessDate() + ".");
        }
        FxRate rate = new FxRate(payload.currency(), payload.rateDate(), rate(payload.buy(), "buy"), rate(payload.mid(), "mid"),
                rate(payload.sell(), "sell"));
        requireOrder(rate.buy(), rate.mid(), "buy", "mid");
        requireOrder(rate.mid(), rate.sell(), "mid", "sell");

        String summary = "Rates " + rate.currency() + " of " + rate.rateDate() + ": buy " + rate.buy().toPlainString() + ", mid "
                + rate.mid().toPlainString() + ", sell " + rate.sell().toPlainString();
        return new Prepared(ApprovalTerms.withoutAmount(context.originBranch(null), summary), () -> {
            rates.save(rate);
            return Effect.completed();
        });
    }

    private static BigDecimal rate(String text, String field) {
        return FxRules.parseRate(text).orElseThrow(() ->
                NxException.invalid(field, "Expected a decimal above zero with at most 9 digits before and 6 behind the point."));
    }

    private static void requireOrder(BigDecimal lower, BigDecimal higher, String lowerField, String higherField) {
        if (lower.compareTo(higher) > 0) {
            throw NxException.invalid(lowerField, "Must not exceed " + higherField + ".");
        }
    }
}
