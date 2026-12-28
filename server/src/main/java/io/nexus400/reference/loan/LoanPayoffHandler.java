package io.nexus400.reference.loan;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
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
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.loan.ActiveLoans.ActiveLoan;
import io.nexus400.rules.LoanCharges.Payoff;
import org.springframework.stereotype.Component;

/** Ends a loan early: everything that is due, the rest of the principal and the interest earned since the last due date. */
@Component
class LoanPayoffHandler implements CommandHandler<LoanPayoffHandler.Payload> {

    record Payload(String loanAccountNo, String fromAccountNo) {
    }

    private final Catalog catalog;
    private final ActiveLoans active;
    private final InstalmentPayment payments;
    private final AccountStore accounts;
    private final LoanStore loans;
    private final LedgerPoster ledger;

    LoanPayoffHandler(Catalog catalog, ActiveLoans active, InstalmentPayment payments, AccountStore accounts, LoanStore loans,
            LedgerPoster ledger) {
        this.catalog = catalog;
        this.active = active;
        this.payments = payments;
        this.accounts = accounts;
        this.loans = loans;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.LOAN_PAYOFF;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        ActiveLoan loan = active.lock(payload.loanAccountNo(), "loanAccountNo", payload.fromAccountNo());
        Account source = AccountRules.existing(loan.locked(), payload.fromAccountNo(), "fromAccountNo");
        AccountRules.requireDebitable(source, "fromAccountNo");
        AccountRules.requireCurrency(source, catalog.baseCurrency(), "fromAccountNo");
        Payoff payoff = loan.terms().charges(catalog.baseCurrency()).payoff(loan.account().ledger(), loan.terms().startDate(),
                loan.plan().stream().map(Instalment::position).toList(), context.businessDate());
        AccountRules.requireFunds(source, payoff.total(), "fromAccountNo");

        String origin = context.originBranch(source.branch());
        String summary = "Pay off loan " + payload.loanAccountNo() + " with " + Money.text(payoff.total()) + " from "
                + payload.fromAccountNo();
        return new Prepared(new ApprovalTerms(origin, payoff.total(), source.currency(), summary),
                () -> Effect.posted(payOff(context, origin, loan, source, payoff)));
    }

    private Posting payOff(CommandContext context, String origin, ActiveLoan loan, Account source, Payoff payoff) {
        Account account = loan.account();
        Posting posting = ledger.post(context.journalHeader(origin), ledger.draft("LNO")
                .debit(source, payoff.total())
                .credit(account, payoff.principal())
                .creditGl(Gl.LOAN_INTEREST_RECEIVABLE, account.branch(), account.currency(), payoff.interestDue())
                .creditGl(Gl.LOAN_INTEREST_INCOME, account.branch(), account.currency(), payoff.accruedInterest())
                .creditGl(Gl.PENALTY_INCOME, account.branch(), account.currency(), payoff.penalty())).orElseThrow();
        loan.plan().stream().filter(instalment -> instalment.state() == Instalment.State.DUE)
                .map(instalment -> payments.claim(loan.terms(), instalment, context.businessDate()))
                .forEach(claim -> loans.markPaid(claim.instalment(), claim.penalty(), posting));
        loans.payOff(account.accountNo());
        accounts.close(account.accountNo(), context.businessDate());
        return posting;
    }
}
