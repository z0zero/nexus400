package io.nexus400.reference.reversal;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Money;
import io.nexus400.reference.cash.Till;
import io.nexus400.reference.cash.TillStore;
import io.nexus400.reference.cash.Vault;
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
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/** Posts the exact mirror of a journal. The original stays untouched; its status is derived from the reversal. */
@Component
class ReversalHandler implements CommandHandler<ReversalHandler.Payload> {

    record Payload(String reference, String reason) {
    }

    private static final String MANUAL_JOURNAL = "GLJ";
    private static final String FINANCE = "FINANCE";
    private static final Set<String> CASH = Set.of("DEP", "WDL");

    /** Money for a biller or merchant leaves the bank with the settlement of the day. */
    private static final Set<String> SETTLED_DAILY = Set.of("BIL", "QRP");

    private final Catalog catalog;
    private final JournalStore journals;
    private final Vault vault;
    private final TillStore tills;
    private final AccountStore accounts;
    private final LedgerPoster ledger;

    ReversalHandler(Catalog catalog, JournalStore journals, Vault vault, TillStore tills, AccountStore accounts, LedgerPoster ledger) {
        this.catalog = catalog;
        this.journals = journals;
        this.vault = vault;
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
        vault.lock(original.lines());
        Optional<Till> till = originalTill(context, original);
        requireAccountsCanFollow(accounts.lock(impact.accountChanges().keySet()), impact);
        till.ifPresent(session -> TillStore.requireCash(session, impact.cashOut(), "reference"));
        vault.requireCash(original.mirrored(), "reference");

        String origin = context.originBranch(null);
        return new Prepared(terms(original, origin), () -> {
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
        if (isManual(original) != FINANCE.equals(context.maker().role().code())) {
            throw new NxException(ErrorCode.FORBIDDEN, "reference", FINANCE + " reverses manual journals and nobody else does.");
        }
        context.requireBranch(original.header().originBranch(), "reference");
        if (SETTLED_DAILY.contains(original.txnCode()) && !original.header().businessDate().equals(context.businessDate())) {
            throw new NxException(ErrorCode.NOT_REVERSIBLE, "reference", "The journal was settled at the end of its business day.");
        }
        return original;
    }

    private static boolean isManual(PostedJournal journal) {
        return MANUAL_JOURNAL.equals(journal.txnCode());
    }

    /** Cash can go back only into the drawer it came from, on the same business date, before that drawer is counted. */
    private Optional<Till> originalTill(CommandContext context, PostedJournal original) {
        if (!CASH.contains(original.txnCode())) {
            return Optional.empty();
        }
        if (original.tillId() == null) {
            throw new NxException(ErrorCode.NOT_REVERSIBLE, "reference", "The cash was not moved in a till session.");
        }
        Till till = tills.lock(original.tillId());
        if (!original.header().businessDate().equals(context.businessDate()) || !till.open()) {
            throw new NxException(ErrorCode.NOT_REVERSIBLE, "reference", "The original till session is over.");
        }
        return Optional.of(till);
    }

    /** Restrictions, inactivity and dormancy do not matter here, but a closed account can neither give nor take money. */
    private static void requireAccountsCanFollow(Map<String, Account> locked, ReversalImpact impact) {
        impact.accountChanges().keySet().forEach(accountNo ->
                AccountRules.requireNotClosed(AccountRules.existing(locked, accountNo, "reference"), "reference"));
        impact.accountChanges().forEach((accountNo, change) -> {
            if (change.signum() < 0) {
                AccountRules.requireFunds(locked.get(accountNo), change.negate(), "reference");
            }
        });
    }

    /** Finance decides on manual journals and on nothing else. A manual journal has no amount that authorities could cover. */
    private ApprovalTerms terms(PostedJournal original, String origin) {
        JournalAmount amount = JournalAmount.of(original.lines());
        String summary = "Reversal of " + original.reference() + " (" + Money.text(amount.amount()) + " " + amount.currency() + ")";
        if (isManual(original)) {
            return ApprovalTerms.withoutAmount(origin, summary).decidedBy(Set.of(FINANCE));
        }
        Set<String> approvers = catalog.approverRoles(operation().name()).stream().filter(role -> !FINANCE.equals(role))
                .collect(Collectors.toSet());
        return new ApprovalTerms(origin, amount.amount(), amount.currency(), summary).decidedBy(approvers);
    }
}
