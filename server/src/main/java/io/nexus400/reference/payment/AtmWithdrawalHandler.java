package io.nexus400.reference.payment;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.money.Currency;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.ChannelLimits;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/** Cash from a machine of the network. It leaves the central ATM position, not a till. */
@Component
class AtmWithdrawalHandler implements CommandHandler<AtmWithdrawalHandler.Payload> {

    record Payload(String accountNo, BigDecimal amount, String terminalId) {
    }

    private final Catalog catalog;
    private final AccountStore accounts;
    private final ChannelLimits limits;
    private final LedgerPoster ledger;

    AtmWithdrawalHandler(Catalog catalog, AccountStore accounts, ChannelLimits limits, LedgerPoster ledger) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.limits = limits;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.ATM_WITHDRAWAL;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Currency rupiah = catalog.baseCurrency();
        Account account = AccountRules.existing(accounts.lock(payload.accountNo()), payload.accountNo(), "accountNo");
        AccountRules.requireDebitable(account, "accountNo");
        AccountRules.requireCurrency(account, rupiah, "accountNo");
        AccountRules.requireScale(payload.amount(), rupiah, "amount");
        limits.check(context.channel(), operation(), context.businessDate(), account, payload.amount());
        BigDecimal fee = catalog.fee(operation().name(), rupiah.code());
        AccountRules.requireFunds(account, payload.amount().add(fee), "amount");

        String origin = context.originBranch(account.branch());
        return Prepared.direct(() -> {
            JournalDraft draft = ledger.draft("ATM").narrative(payload.terminalId())
                    .debit(account, payload.amount())
                    .creditGl(Gl.ATM_CASH, Branch.HEAD_OFFICE, rupiah.code(), payload.amount())
                    .fee(account, fee);
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft));
        });
    }
}
