package io.nexus400.reference.cash;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/** Moves cash from the branch vault into the user's drawer. */
@Component
class TillOpenHandler implements CommandHandler<TillOpenHandler.Payload> {

    record Payload(BigDecimal amount) {
    }

    private final TillStore tills;
    private final LedgerPoster ledger;
    private final Currency cash;

    TillOpenHandler(TillStore tills, LedgerPoster ledger, Catalog catalog) {
        this.tills = tills;
        this.ledger = ledger;
        this.cash = catalog.baseCurrency();
    }

    @Override
    public Operation operation() {
        return Operation.TILL_OPEN;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        tills.lockOwner(context.maker().userId());
        if (tills.lockOpen(context.maker().userId()).isPresent()) {
            throw new NxException(ErrorCode.TILL_ALREADY_OPEN);
        }
        AccountRules.requireScale(payload.amount(), cash, "amount");
        return Prepared.direct(() -> {
            String branch = context.maker().branch();
            String tillId = tills.open(context.maker(), context.businessDate(), cash.code(), payload.amount());
            JournalDraft draft = ledger.draft("TIL").till(tillId)
                    .debitGl(Gl.TELLER_CASH, branch, cash.code(), payload.amount())
                    .creditGl(Gl.VAULT_CASH, branch, cash.code(), payload.amount());
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(branch), draft));
        });
    }
}
