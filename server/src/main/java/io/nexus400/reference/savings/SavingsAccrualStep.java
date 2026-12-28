package io.nexus400.reference.savings;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import io.nexus400.core.money.Rounding;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.AccountStore.Accrual;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.savings.AccrualStore.DailyInterest;
import io.nexus400.rules.CalendarRules;
import io.nexus400.rules.SavingsInterest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** Interest of the days until the next business date, with one journal per branch and currency. */
@Component
class SavingsAccrualStep implements BatchStep {

    private final Catalog catalog;
    private final AccrualStore accruals;
    private final AccountSweep sweep;
    private final AccountStore accounts;
    private final LedgerPoster ledger;

    SavingsAccrualStep(Catalog catalog, AccrualStore accruals, AccountSweep sweep, AccountStore accounts, LedgerPoster ledger) {
        this.catalog = catalog;
        this.accruals = accruals;
        this.sweep = sweep;
        this.accounts = accounts;
        this.ledger = ledger;
    }

    @Override
    public StepName name() {
        return StepName.SAVINGS_ACCRUAL;
    }

    @Override
    public List<Part> parts(BatchContext context) {
        return accruals.groups();
    }

    @Override
    public Tally run(BatchContext context, Part group) {
        LocalDate date = context.businessDate();
        long days = ChronoUnit.DAYS.between(date, CalendarRules.next(date, catalog.calendar()));
        Currency currency = catalog.currency(group.currency());
        List<DailyInterest> interest = new ArrayList<>();
        sweep.forEach(accruals.outstanding(group, date), account -> interest.add(accrue(account, days, currency)));

        Optional<Posting> posting = post(context, group, interest);
        accruals.insert(interest, date, days, posting.map(Posting::journalNo).orElse(null));
        accounts.saveAccruals(interest.stream()
                .map(entry -> new Accrual(entry.accountNo(), entry.runningTotal(), entry.posted())).toList());
        return new Tally(interest.size(), posting.isPresent() ? 1 : 0);
    }

    /** The ledger follows the rounded running total, so fractions carry over to the next day instead of getting lost. */
    private DailyInterest accrue(Account account, long days, Currency currency) {
        BigDecimal rate = SavingsInterest.rate(catalog.product(account.productCode()).rateTiers(), account.ledger());
        BigDecimal accrued = SavingsInterest.accrued(account.ledger(), rate, days);
        BigDecimal runningTotal = account.accruedInterest().add(accrued);
        BigDecimal posted = Rounding.round(runningTotal, currency);
        return new DailyInterest(account.accountNo(), account.ledger(), rate, accrued, runningTotal, posted,
                posted.subtract(account.accruedPosted()));
    }

    private Optional<Posting> post(BatchContext context, Part group, List<DailyInterest> interest) {
        BigDecimal total = interest.stream().map(DailyInterest::postedDelta).reduce(Money.ZERO, BigDecimal::add);
        return ledger.post(context.journalHeader(), ledger.draft("ACS")
                .debitGl(Gl.SAVINGS_INTEREST_EXPENSE, group.branch(), group.currency(), total)
                .creditGl(Gl.INTEREST_PAYABLE, group.branch(), group.currency(), total));
    }
}
