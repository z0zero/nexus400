package io.nexus400.reference.loan;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalHeader;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.time.LocalDate;
import org.springframework.stereotype.Component;

/** Pays one due instalment, whether the borrower brings the money or the end of day collects it. */
@Component
class InstalmentPayment {

    /** A due instalment with what its delay costs on a business date. */
    record Claim(Instalment instalment, BigDecimal penalty) {

        BigDecimal total() {
            return instalment.principal().add(instalment.interest()).add(penalty);
        }
    }

    private final Catalog catalog;
    private final AccountStore accounts;
    private final LoanStore loans;
    private final LedgerPoster ledger;

    InstalmentPayment(Catalog catalog, AccountStore accounts, LoanStore loans, LedgerPoster ledger) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.loans = loans;
        this.ledger = ledger;
    }

    Claim claim(Loan loan, Instalment instalment, LocalDate businessDate) {
        return new Claim(instalment, loan.charges(catalog.baseCurrency())
                .penalty(instalment.principal().add(instalment.interest()), instalment.recognisedOn(), businessDate));
    }

    /** @param loan the loan account as it stands now, because the last principal closes it */
    Posting post(JournalHeader header, Account loan, Account payer, Claim claim) {
        Instalment instalment = claim.instalment();
        Posting posting = ledger.post(header, ledger.draft("LNR")
                .debit(payer, claim.total())
                .creditGl(Gl.LOAN_INTEREST_RECEIVABLE, loan.branch(), loan.currency(), instalment.interest())
                .credit(loan, instalment.principal())
                .creditGl(Gl.PENALTY_INCOME, loan.branch(), loan.currency(), claim.penalty())).orElseThrow();
        loans.markPaid(instalment, claim.penalty(), posting);
        if (loan.ledger().compareTo(instalment.principal()) == 0) {
            loans.payOff(loan.accountNo());
            accounts.close(loan.accountNo(), header.businessDate());
        }
        return posting;
    }
}
