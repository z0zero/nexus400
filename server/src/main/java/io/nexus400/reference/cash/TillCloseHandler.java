package io.nexus400.reference.cash;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.money.Currency;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.recon.ExceptionStore;
import io.nexus400.reference.recon.ExceptionStore.NewException;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/** Closes the user's till with the counted cash and opens an exception for any difference. */
@Component
class TillCloseHandler implements CommandHandler<TillCloseHandler.Payload> {

    record Payload(BigDecimal countedAmount) {
    }

    private final TillStore tills;
    private final TillClosing closing;
    private final ExceptionStore exceptions;
    private final Currency cash;

    TillCloseHandler(TillStore tills, TillClosing closing, ExceptionStore exceptions, Catalog catalog) {
        this.tills = tills;
        this.closing = closing;
        this.exceptions = exceptions;
        this.cash = catalog.baseCurrency();
    }

    @Override
    public Operation operation() {
        return Operation.TILL_CLOSE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Till till = tills.requireOpen(context.maker());
        AccountRules.requireScale(payload.countedAmount(), cash, "countedAmount");
        return Prepared.direct(() -> close(context, till, payload.countedAmount()));
    }

    private Effect close(CommandContext context, Till till, BigDecimal counted) {
        BigDecimal difference = counted.subtract(till.expected());
        Effect effect = Effect.postedOrCompleted(closing.close(context.journalHeader(till.branch()), till, counted))
                .with("tillDifference", difference);
        if (difference.signum() != 0) {
            exceptions.open(cashDifference(context, till, difference)).ifPresent(id -> effect.with("exceptionId", id));
        }
        return effect;
    }

    private static NewException cashDifference(CommandContext context, Till till, BigDecimal difference) {
        return new NewException("CASH_DIFFERENCE", context.businessDate(), till.branch(), difference.abs(), till.currency(), till.tillId(),
                "Till of " + till.userId() + (difference.signum() < 0 ? " is short" : " is over"), null);
    }
}
