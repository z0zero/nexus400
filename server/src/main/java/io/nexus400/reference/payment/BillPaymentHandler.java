package io.nexus400.reference.payment;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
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
import io.nexus400.reference.ledger.ChannelLimits;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.rules.Narrative;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/** Collects a bill for a biller. The bank owes the money until it settles with the biller by manual journal. */
@Component
class BillPaymentHandler implements CommandHandler<BillPaymentHandler.Payload> {

    record Payload(String billerCode, String billReference, String fromAccountNo, BigDecimal amount) {
    }

    private final Catalog catalog;
    private final PayeeStore payees;
    private final AccountStore accounts;
    private final ChannelLimits limits;
    private final LedgerPoster ledger;

    BillPaymentHandler(Catalog catalog, PayeeStore payees, AccountStore accounts, ChannelLimits limits, LedgerPoster ledger) {
        this.catalog = catalog;
        this.payees = payees;
        this.accounts = accounts;
        this.limits = limits;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.BILL_PAYMENT;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Payee biller = payees.requireBiller(payload.billerCode(), "billerCode");
        Currency rupiah = catalog.baseCurrency();
        Account from = AccountRules.existing(accounts.lock(payload.fromAccountNo()), payload.fromAccountNo(), "fromAccountNo");
        AccountRules.requireDebitable(from, "fromAccountNo");
        AccountRules.requireCurrency(from, rupiah, "fromAccountNo");
        AccountRules.requireScale(payload.amount(), rupiah, "amount");
        limits.check(context.channel(), operation(), context.businessDate(), from, payload.amount());
        BigDecimal fee = catalog.fee(operation().name(), rupiah.code());
        AccountRules.requireFunds(from, payload.amount().add(fee), "amount");

        String origin = context.originBranch(from.branch());
        String summary = "Bill of " + biller.name() + " " + Money.text(payload.amount()) + " " + rupiah.code() + " from "
                + from.accountNo();
        return new Prepared(new ApprovalTerms(origin, payload.amount(), rupiah.code(), summary), () -> {
            JournalDraft draft = ledger.draft("BIL").narrative(Narrative.of(biller.code(), payload.billReference()))
                    .debit(from, payload.amount())
                    .creditGl(Gl.BILLER_SETTLEMENT, Branch.HEAD_OFFICE, rupiah.code(), payload.amount())
                    .fee(from, fee);
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft));
        });
    }
}
