package io.nexus400.reference.loan;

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
import io.nexus400.reference.loan.ActiveLoans.ActiveLoan;
import io.nexus400.reference.loan.InstalmentPayment.Claim;
import org.springframework.stereotype.Component;

/** Pays the oldest due instalment with its penalty from an account of the borrower's choice. */
@Component
class LoanRepayHandler implements CommandHandler<LoanRepayHandler.Payload> {

    record Payload(String loanAccountNo, String fromAccountNo) {
    }

    private final Catalog catalog;
    private final ActiveLoans active;
    private final InstalmentPayment payments;

    LoanRepayHandler(Catalog catalog, ActiveLoans active, InstalmentPayment payments) {
        this.catalog = catalog;
        this.active = active;
        this.payments = payments;
    }

    @Override
    public Operation operation() {
        return Operation.LOAN_REPAY;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        ActiveLoan loan = active.lock(payload.loanAccountNo(), "loanAccountNo", payload.fromAccountNo());
        Instalment oldest = loan.plan().stream().filter(instalment -> instalment.state() == Instalment.State.DUE).findFirst()
                .orElseThrow(() -> NxException.onField(ErrorCode.NO_INSTALMENT_DUE, "loanAccountNo"));
        Account source = AccountRules.existing(loan.locked(), payload.fromAccountNo(), "fromAccountNo");
        AccountRules.requireDebitable(source, "fromAccountNo");
        AccountRules.requireCurrency(source, catalog.baseCurrency(), "fromAccountNo");
        Claim claim = payments.claim(loan.terms(), oldest, context.businessDate());
        AccountRules.requireFunds(source, claim.total(), "fromAccountNo");

        String origin = context.originBranch(source.branch());
        String summary = "Repay instalment " + oldest.number() + " of loan " + payload.loanAccountNo() + " with "
                + Money.text(claim.total()) + " from " + payload.fromAccountNo();
        return new Prepared(new ApprovalTerms(origin, claim.total(), source.currency(), summary),
                () -> Effect.posted(payments.post(context.journalHeader(origin), loan.account(), source, claim)));
    }
}
