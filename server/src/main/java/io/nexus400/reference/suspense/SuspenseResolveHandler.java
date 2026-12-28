package io.nexus400.reference.suspense;

import io.nexus400.core.catalog.Branch;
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
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import org.springframework.stereotype.Component;

/** Gives money in suspense to a customer or back to the rail it came from. The item is locked before the account. */
@Component
class SuspenseResolveHandler implements CommandHandler<SuspenseResolveHandler.Payload> {

    enum Action { CREDIT_ACCOUNT, RETURN }

    record Payload(String suspenseId, Action action, String accountNo) {
    }

    private final Catalog catalog;
    private final SuspenseStore suspense;
    private final AccountStore accounts;
    private final LedgerPoster ledger;

    SuspenseResolveHandler(Catalog catalog, SuspenseStore suspense, AccountStore accounts, LedgerPoster ledger) {
        this.catalog = catalog;
        this.suspense = suspense;
        this.accounts = accounts;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.SUSPENSE_RESOLVE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        SuspenseItem item = suspense.lockOpen(payload.suspenseId())
                .orElseThrow(() -> NxException.onField(ErrorCode.SUSPENSE_NOT_OPEN, "suspenseId"));
        return switch (payload.action()) {
            case CREDIT_ACCOUNT -> credit(context, item, payload.accountNo());
            case RETURN -> giveBack(context, item);
        };
    }

    private Prepared credit(CommandContext context, SuspenseItem item, String accountNo) {
        if (accountNo == null) {
            throw NxException.invalid("accountNo", "Required to credit an account.");
        }
        Currency rupiah = catalog.baseCurrency();
        Account account = AccountRules.existing(accounts.lock(accountNo), accountNo, "accountNo");
        AccountRules.requireCreditable(account, "accountNo");
        AccountRules.requireCurrency(account, rupiah, "accountNo");

        String origin = context.originBranch(null);
        ApprovalTerms terms = new ApprovalTerms(origin, item.amount(), rupiah.code(),
                "Credit " + amountOf(item, rupiah) + " to " + accountNo);
        return new Prepared(terms, () -> resolve(context, origin, item,
                released(item, rupiah).narrative("Credit of " + item.suspenseId()).credit(account, item.amount())));
    }

    private Prepared giveBack(CommandContext context, SuspenseItem item) {
        Currency rupiah = catalog.baseCurrency();
        String origin = context.originBranch(null);
        ApprovalTerms terms = ApprovalTerms.withoutAmount(origin, "Return " + amountOf(item, rupiah) + " to " + item.rail());
        return new Prepared(terms, () -> resolve(context, origin, item,
                released(item, rupiah).narrative("Return of " + item.suspenseId())
                        .creditGl(catalog.rail(item.rail()).settlementGl(), Branch.HEAD_OFFICE, rupiah.code(), item.amount())));
    }

    private static String amountOf(SuspenseItem item, Currency rupiah) {
        return item.suspenseId() + " (" + Money.text(item.amount()) + " " + rupiah.code() + ")";
    }

    private JournalDraft released(SuspenseItem item, Currency rupiah) {
        return ledger.draft("SUR").debitGl(Gl.SUSPENSE, Branch.HEAD_OFFICE, rupiah.code(), item.amount());
    }

    private Effect resolve(CommandContext context, String origin, SuspenseItem item, JournalDraft draft) {
        Posting resolution = ledger.post(context.journalHeader(origin), draft).orElseThrow();
        suspense.resolve(item.suspenseId(), resolution);
        return Effect.posted(resolution);
    }
}
