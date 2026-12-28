package io.nexus400.reference.loan;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/** The way repayment and payoff get hold of a running loan together with the account that pays. */
@Component
class ActiveLoans {

    /** @param locked the loan account and, if it exists, the paying account */
    record ActiveLoan(Loan terms, Account account, List<Instalment> plan, Map<String, Account> locked) {
    }

    private static final String FIELD = "loanAccountNo";

    private final AccountStore accounts;
    private final LoanStore loans;

    ActiveLoans(AccountStore accounts, LoanStore loans) {
        this.accounts = accounts;
        this.loans = loans;
    }

    ActiveLoan lock(String loanAccountNo, String payingAccountNo) {
        Map<String, Account> locked = accounts.lock(loanAccountNo, payingAccountNo);
        Account account = AccountRules.existing(locked, loanAccountNo, FIELD);
        Loan loan = loans.find(loanAccountNo).filter(found -> found.status() == Loan.Status.ACTIVE)
                .orElseThrow(() -> NxException.onField(ErrorCode.LOAN_NOT_ACTIVE, FIELD));
        return new ActiveLoan(loan, account, loans.instalments(loanAccountNo), locked);
    }
}
