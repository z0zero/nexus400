package io.nexus400.reference.reversal;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import io.nexus400.reference.cash.Till;
import io.nexus400.reference.cash.TillStore;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.JournalAmount;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.JournalStore;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.PostedJournal;
import java.math.BigDecimal;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** Posts the exact mirror of a journal. The original stays untouched; its status is derived from the reversal. */
@Component
class ReversalHandler implements CommandHandler<ReversalHandler.Payload> {

    record Payload(String reference, String reason) {
    }

    private final Catalog catalog;
    private final JournalStore journals;
    private final TillStore tills;
    private final AccountStore accounts;
    private final LedgerPoster ledger;

    ReversalHandler(Catalog catalog, JournalStore journals, TillStore tills, AccountStore accounts, LedgerPoster ledger) {
        this.catalog = catalog;
        this.journals = journals;
        this.tills = tills;
        this.accounts = accounts;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.REVERSAL;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        PostedJournal original = reversible(context, payload.reference());
        ReversalImpact impact = ReversalImpact.of(original);
        Optional<Till> till = originalTill(context, original);
        requireAccountsCanFollow(accounts.lock(impact.accountChanges().keySet()), impact);
        till.ifPresent(session -> TillStore.requireCash(session, impact.cashOut(), "reference"));

        String origin = context.originBranch(impact.debitedBranch());
        JournalAmount amount = JournalAmount.of(original.lines());
        String summary = "Reversal of " + original.reference() + " (" + Money.text(amount.amount()) + " " + amount.currency() + ")";
        return new Prepared(new ApprovalTerms(origin, amount.amount(), amount.currency(), summary), () -> {
            till.ifPresent(session -> tills.move(session.tillId(), impact.cashIn(), impact.cashOut()));
            JournalDraft draft = ledger.draft("REV").narrative(payload.reason()).till(original.tillId()).reverse(original);
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft));
        });
    }

    private PostedJournal reversible(CommandContext context, String reference) {
        PostedJournal original = journals.lock(reference)
                .orElseThrow(() -> NxException.onField(ErrorCode.JOURNAL_NOT_FOUND, "reference"));
        if (!catalog.txnCode(original.txnCode()).reversible()) {
            throw new NxException(ErrorCode.NOT_REVERSIBLE, "reference", "Transaction code " + original.txnCode() + ".");
        }
        if (original.reversed()) {
            throw NxException.onField(ErrorCode.ALREADY_REVERSED, "reference");
        }
        if (!context.maker().mayActFor(original.originBranch())) {
            throw new NxException(ErrorCode.BRANCH_SCOPE, "reference", "Origin branch is " + original.originBranch() + ".");
        }
        return original;
    }

    /** Cash can go back only into the drawer it came from, on the same business date, before that drawer is counted. */
    private Optional<Till> originalTill(CommandContext context, PostedJournal original) {
        if (original.tillId() == null) {
            return Optional.empty();
        }
        Till till = tills.lock(original.tillId());
        if (!original.businessDate().equals(context.businessDate()) || !till.open()) {
            throw new NxException(ErrorCode.NOT_REVERSIBLE, "reference", "The original till session is over.");
        }
        return Optional.of(till);
    }

    /** Restrictions and dormancy do not matter here, but a closed account can neither give nor take money. */
    private static void requireAccountsCanFollow(Map<String, Account> locked, ReversalImpact impact) {
        impact.accountChanges().forEach((accountNo, change) -> {
            Account account = AccountRules.existing(locked, accountNo, "reference");
            AccountRules.requireNotClosed(account, "reference");
            if (change.signum() < 0) {
                AccountRules.requireFunds(account, change.negate(), "reference");
            }
        });
    }
}
