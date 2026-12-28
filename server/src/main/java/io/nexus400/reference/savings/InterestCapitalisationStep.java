package io.nexus400.reference.savings;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.money.Money;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.AccountStore.Accrual;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.parameter.ParameterStore;
import io.nexus400.reference.savings.PeriodEndStore.Capitalisation;
import io.nexus400.rules.InterestTax;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * Pays the interest of the month to each account, less tax. It works branch by branch, which is ascending by account because an
 * account number starts with its branch.
 */
@Component
class InterestCapitalisationStep implements BatchStep {

    private final Catalog catalog;
    private final PeriodEndStore periodEnds;
    private final AccountSweep sweep;
    private final AccountStore accounts;
    private final ParameterStore parameters;
    private final LedgerPoster ledger;

    InterestCapitalisationStep(Catalog catalog, PeriodEndStore periodEnds, AccountSweep sweep, AccountStore accounts,
            ParameterStore parameters, LedgerPoster ledger) {
        this.catalog = catalog;
        this.periodEnds = periodEnds;
        this.sweep = sweep;
        this.accounts = accounts;
        this.parameters = parameters;
        this.ledger = ledger;
    }

    @Override
    public StepName name() {
        return StepName.INTEREST_CAPITALISATION;
    }

    @Override
    public List<Part> parts(BatchContext context) {
        return periodEnds.branchesWithInterest(context.businessDate());
    }

    @Override
    public Tally run(BatchContext context, Part branch) {
        InterestTax tax = parameters.interestTax();
        List<Capitalisation> paid = new ArrayList<>();
        sweep.forEach(periodEnds.accountsWithInterest(branch.branch(), context.businessDate()),
                account -> paid.add(capitalise(context, account, tax)));
        periodEnds.insertCapitalisations(paid, context.businessDate());
        accounts.saveAccruals(paid.stream().map(entry -> new Accrual(entry.accountNo(), BigDecimal.ZERO, Money.ZERO)).toList());
        return new Tally(paid.size(), (int) paid.stream().map(Capitalisation::journalNo).filter(Objects::nonNull).count());
    }

    /** Pays what the ledger already owes. The fraction it never showed is dropped with the reset of the accrual. */
    private Capitalisation capitalise(BatchContext context, Account account, InterestTax interestTax) {
        BigDecimal gross = account.accruedPosted();
        BigDecimal tax = interestTax.on(gross, account.ledger(), catalog.currency(account.currency()));
        Optional<Posting> posting = ledger.post(context.journalHeader(), ledger.draft("INC")
                .debitGl(Gl.INTEREST_PAYABLE, account.branch(), account.currency(), gross)
                .credit(account, gross)
                .debit(account, tax)
                .creditGl(Gl.TAX_PAYABLE, account.branch(), account.currency(), tax));
        return new Capitalisation(account.accountNo(), gross, tax, posting.map(Posting::journalNo).orElse(null));
    }
}
