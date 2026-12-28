package io.nexus400.reference.cash;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.command.UserContext;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.recon.ExceptionStore;
import io.nexus400.reference.recon.ExceptionStore.NewException;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/**
 * Closes a till with the counted cash and opens an exception for any difference. A supervisor may close the till of a colleague,
 * for example when the colleague has left.
 */
@Component
class TillCloseHandler implements CommandHandler<TillCloseHandler.Payload> {

    record Payload(BigDecimal countedAmount, String tellerId) {
    }

    private static final String SUPERVISE = "till:supervise";

    private final TillStore tills;
    private final TillClosing closing;
    private final ExceptionStore exceptions;
    private final Catalog catalog;

    TillCloseHandler(TillStore tills, TillClosing closing, ExceptionStore exceptions, Catalog catalog) {
        this.tills = tills;
        this.closing = closing;
        this.exceptions = exceptions;
        this.catalog = catalog;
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
        UserContext closer = context.maker();
        String owner = payload.tellerId() == null ? closer.userId() : payload.tellerId();
        if (!owner.equals(closer.userId()) && !closer.role().permits(SUPERVISE)) {
            throw new NxException(ErrorCode.FORBIDDEN, "tellerId", "Requires " + SUPERVISE + ".");
        }
        Till till = tills.requireOpen(context, owner);
        context.requireBranch(till.branch(), "tellerId");
        AccountRules.requireScale(payload.countedAmount(), catalog.baseCurrency(), "countedAmount");
        BigDecimal difference = payload.countedAmount().subtract(till.expected());

        String summary = "Close till of " + owner + ", difference " + Money.text(difference) + " " + till.currency();
        ApprovalTerms terms = new ApprovalTerms(till.branch(), difference.abs(), till.currency(), summary)
                .inTill(till.tillId())
                .notDecidedBy(owner)
                .overTillAuthority(needsSecondPerson(closer, till, difference.abs()));
        return new Prepared(terms, () -> close(context, till, payload.countedAmount()));
    }

    private boolean needsSecondPerson(UserContext closer, Till till, BigDecimal difference) {
        if (difference.signum() == 0) {
            return false;
        }
        BigDecimal ofTheDay = tills.differences(till.userId(), till.businessDate()).add(difference);
        return !till.userId().equals(closer.userId()) || ofTheDay.compareTo(catalog.tillDifferenceAuthority(closer.role())) > 0;
    }

    private Effect close(CommandContext context, Till till, BigDecimal counted) {
        BigDecimal difference = counted.subtract(till.expected());
        Effect effect = Effect.postedOrCompleted(closing.close(context.journalHeader(till.branch()), till, counted))
                .with("tillDifference", difference);
        if (difference.signum() == 0) {
            return effect;
        }
        return exceptions.open(cashDifference(context, till, difference)).map(id -> effect.with("exceptionId", id)).orElse(effect);
    }

    private static NewException cashDifference(CommandContext context, Till till, BigDecimal difference) {
        return new NewException("CASH_DIFFERENCE", context.businessDate(), till.branch(), difference.abs(), till.currency(), till.tillId(),
                "Till of " + till.userId() + (difference.signum() < 0 ? " is short" : " is over"), null);
    }
}
