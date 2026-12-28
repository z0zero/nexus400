package io.nexus400.reference.loan;

import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.LedgerPoster;
import java.util.List;
import org.springframework.stereotype.Component;

/** Turns instalments whose date has come into claims and recognises their interest. The state of the instalment is the marker. */
@Component
class LoanDueStep implements BatchStep {

    private final AccountStore accounts;
    private final LoanStore loans;
    private final LedgerPoster ledger;

    LoanDueStep(AccountStore accounts, LoanStore loans, LedgerPoster ledger) {
        this.accounts = accounts;
        this.loans = loans;
        this.ledger = ledger;
    }

    @Override
    public StepName name() {
        return StepName.LOAN_DUE;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        loans.lockAccounts(Instalment.State.SCHEDULED, context.businessDate());
        List<Instalment> fallingDue = loans.instalments(Instalment.State.SCHEDULED, context.businessDate());
        int journals = 0;
        for (Instalment instalment : fallingDue) {
            Account loan = accounts.lock(instalment.accountNo()).get(instalment.accountNo());
            boolean posted = ledger.post(context.journalHeader(), ledger.draft("LNI")
                    .debitGl(Gl.LOAN_INTEREST_RECEIVABLE, loan.branch(), loan.currency(), instalment.interest())
                    .creditGl(Gl.LOAN_INTEREST_INCOME, loan.branch(), loan.currency(), instalment.interest())).isPresent();
            loans.markDue(instalment, context.businessDate());
            journals += posted ? 1 : 0;
        }
        return new Tally(fallingDue.size(), journals);
    }
}
