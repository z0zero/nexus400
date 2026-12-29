package io.nexus400.reference.account;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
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
import io.nexus400.reference.parameter.ParameterStore;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;

/** Pays out balance and accrued interest and ends the account. Nothing may still depend on it. */
@Component
class AccountCloseHandler implements CommandHandler<AccountCloseHandler.Payload> {

    record Payload(String accountNo, String payoutAccountNo, String reason) {
    }

    private final AccountStore accounts;
    private final AccountObligations obligations;
    private final ParameterStore parameters;
    private final Catalog catalog;
    private final LedgerPoster ledger;

    AccountCloseHandler(AccountStore accounts, AccountObligations obligations, ParameterStore parameters, Catalog catalog,
            LedgerPoster ledger) {
        this.accounts = accounts;
        this.obligations = obligations;
        this.parameters = parameters;
        this.catalog = catalog;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.ACCOUNT_CLOSE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Map<String, Account> locked = accounts.lock(accountNumbers(payload));
        Account account = AccountRules.existing(locked, payload.accountNo(), "accountNo");
        context.requireBranch(account.branch(), "accountNo");
        AccountRules.requireUnrestrictedDebit(account, "accountNo");
        obligations.requireNone(account, "accountNo");

        BigDecimal interest = account.accruedPosted();
        BigDecimal tax = parameters.interestTax().on(interest, account.ledger(), catalog.currency(account.currency()));
        BigDecimal payout = account.ledger().add(interest).subtract(tax);
        Account receiver = payload.payoutAccountNo() == null ? null : receiver(locked, account, payload.payoutAccountNo());
        if (receiver == null && payout.signum() != 0) {
            throw new NxException(ErrorCode.BALANCE_NOT_ZERO, "payoutAccountNo", "A payout account is needed for " + Money.text(payout) + ".");
        }

        String origin = context.originBranch(null);
        String summary = "Close account " + account.accountNo() + " with payout " + Money.text(payout) + ": " + payload.reason();
        return new Prepared(new ApprovalTerms(origin, payout, account.currency(), summary), () -> {
            JournalDraft draft = ledger.draft("CLS").narrative(payload.reason())
                    .debitGl(Gl.INTEREST_PAYABLE, account.branch(), account.currency(), interest)
                    .credit(account, interest)
                    .debit(account, tax)
                    .creditGl(Gl.TAX_PAYABLE, account.branch(), account.currency(), tax);
            if (receiver != null) {
                draft.debit(account, payout).credit(receiver, payout);
            }
            Effect effect = Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft));
            accounts.close(account.accountNo(), context.businessDate());
            return effect;
        });
    }

    private static List<String> accountNumbers(Payload payload) {
        return Stream.of(payload.accountNo(), payload.payoutAccountNo()).filter(Objects::nonNull).toList();
    }

    private Account receiver(Map<String, Account> locked, Account closing, String payoutAccountNo) {
        Account receiver = AccountRules.existing(locked, payoutAccountNo, "payoutAccountNo");
        if (receiver.accountNo().equals(closing.accountNo())) {
            throw NxException.onField(ErrorCode.SAME_ACCOUNT, "payoutAccountNo");
        }
        AccountRules.requireCreditable(receiver, "payoutAccountNo");
        AccountRules.requireCurrency(receiver, catalog.currency(closing.currency()), "payoutAccountNo");
        return receiver;
    }
}
