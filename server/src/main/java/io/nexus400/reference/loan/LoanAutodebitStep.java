package io.nexus400.reference.loan;

import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountStatus;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.loan.InstalmentPayment.Claim;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/** Collects due instalments from the settlement accounts. The state of the instalment is the marker. */
@Component
class LoanAutodebitStep implements BatchStep {

    private final AccountStore accounts;
    private final LoanStore loans;
    private final InstalmentPayment payments;

    LoanAutodebitStep(AccountStore accounts, LoanStore loans, InstalmentPayment payments) {
        this.accounts = accounts;
        this.loans = loans;
        this.payments = payments;
    }

    @Override
    public StepName name() {
        return StepName.LOAN_AUTODEBIT;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        loans.lockAccounts(Instalment.State.DUE, context.businessDate());
        Map<String, List<Instalment>> dueByLoan = loans.instalments(Instalment.State.DUE, context.businessDate()).stream()
                .collect(Collectors.groupingBy(Instalment::accountNo, TreeMap::new, Collectors.toList()));
        int collected = 0;
        for (Map.Entry<String, List<Instalment>> due : dueByLoan.entrySet()) {
            collected += collect(context, loans.find(due.getKey()).orElseThrow(), due.getValue());
        }
        return new Tally(collected, collected);
    }

    /** Stops at the first instalment that cannot be paid, so that a later one is never paid before it. */
    private int collect(BatchContext context, Loan loan, List<Instalment> due) {
        int collected = 0;
        for (Instalment instalment : due) {
            Claim claim = payments.claim(loan, instalment, context.businessDate());
            // Asked again for every instalment, because the one before has changed both balances.
            Map<String, Account> locked = accounts.lock(loan.accountNo(), loan.settlementAccountNo());
            Account settlement = locked.get(loan.settlementAccountNo());
            if (!canPay(settlement, claim.total())) {
                break;
            }
            payments.post(context.journalHeader(), locked.get(loan.accountNo()), settlement, claim);
            collected++;
        }
        return collected;
    }

    private static boolean canPay(Account settlement, BigDecimal amount) {
        return settlement.status() == AccountStatus.ACTIVE && !settlement.restriction().blocksDebit()
                && settlement.available().compareTo(amount) >= 0;
    }
}
