package io.nexus400.reference.suspense;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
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
import io.nexus400.reference.suspense.SuspenseStore.NewItem;
import java.math.BigDecimal;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Takes money from a rail. The bank has received it whatever the account looks like, so an account that cannot be credited does
 * not refuse the command: the money waits in suspense with the reason.
 */
@Component
class IncomingCreditHandler implements CommandHandler<IncomingCreditHandler.Payload> {

    record Payload(String rail, String toAccountNo, BigDecimal amount, String senderBank, String senderName) {
    }

    /** Exactly one of the two is set. */
    private record Destination(Account account, ErrorCode obstacle) {
    }

    private final Catalog catalog;
    private final AccountStore accounts;
    private final LedgerPoster ledger;
    private final SuspenseStore suspense;

    IncomingCreditHandler(Catalog catalog, AccountStore accounts, LedgerPoster ledger, SuspenseStore suspense) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.ledger = ledger;
        this.suspense = suspense;
    }

    @Override
    public Operation operation() {
        return Operation.INCOMING_CREDIT;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Currency rupiah = catalog.baseCurrency();
        AccountRules.requireScale(payload.amount(), rupiah, "amount");
        Destination destination = destination(accounts.lock(payload.toAccountNo()), payload.toAccountNo(), rupiah);
        return Prepared.direct(() -> destination.obstacle() == null
                ? Effect.posted(post(context, payload, received("EXI", payload, rupiah).credit(destination.account(), payload.amount())))
                : park(context, payload, rupiah, destination.obstacle()));
    }

    /** An account that can never take rupiah is named as such, whatever else stands against the credit. */
    private static Destination destination(Map<String, Account> locked, String accountNo, Currency rupiah) {
        try {
            Account account = AccountRules.existing(locked, accountNo, "toAccountNo");
            AccountRules.requireTransactional(account, "toAccountNo");
            AccountRules.requireCurrency(account, rupiah, "toAccountNo");
            AccountRules.requireCreditable(account, "toAccountNo");
            return new Destination(account, null);
        } catch (NxException refusal) {
            return new Destination(null, refusal.code());
        }
    }

    private Effect park(CommandContext context, Payload payload, Currency rupiah, ErrorCode reason) {
        Posting parked = post(context, payload, received("SUS", payload, rupiah)
                .creditGl(Gl.SUSPENSE, Branch.HEAD_OFFICE, rupiah.code(), payload.amount()));
        String suspenseId = suspense.insert(new NewItem(payload.rail(), payload.toAccountNo(), payload.amount(), rupiah.code(), reason,
                payload.senderBank(), payload.senderName()), parked);
        return Effect.posted(parked).with("suspenseId", suspenseId);
    }

    private JournalDraft received(String txnCode, Payload payload, Currency rupiah) {
        return ledger.draft(txnCode)
                .debitGl(catalog.rail(payload.rail()).settlementGl(), Branch.HEAD_OFFICE, rupiah.code(), payload.amount());
    }

    private Posting post(CommandContext context, Payload payload, JournalDraft draft) {
        return ledger.post(context.journalHeader(context.originBranch(null)), draft.narrative(payload.senderName())).orElseThrow();
    }
}
