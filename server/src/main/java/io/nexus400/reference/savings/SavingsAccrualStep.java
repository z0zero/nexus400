package io.nexus400.reference.savings;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Rounding;
import io.nexus400.reference.accrual.DailyInterest;
import io.nexus400.reference.accrual.InterestAccruals;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.rules.CalendarRules;
import io.nexus400.rules.SavingsInterest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;

/** Interest of the days until the next business date, with one journal per branch and currency. */
@Component
class SavingsAccrualStep implements BatchStep {

    private final Catalog catalog;
    private final SavingsAccrualStore earning;
    private final AccountSweep sweep;
    private final InterestAccruals accruals;

    SavingsAccrualStep(Catalog catalog, SavingsAccrualStore earning, AccountSweep sweep, InterestAccruals accruals) {
        this.catalog = catalog;
        this.earning = earning;
        this.sweep = sweep;
        this.accruals = accruals;
    }

    @Override
    public StepName name() {
        return StepName.SAVINGS_ACCRUAL;
    }

    @Override
    public List<Part> parts(BatchContext context) {
        return earning.groups();
    }

    @Override
    public Tally run(BatchContext context, Part group) {
        LocalDate date = context.businessDate();
        long days = ChronoUnit.DAYS.between(date, CalendarRules.next(date, catalog.calendar()));
        Currency currency = catalog.currency(group.currency());
        List<DailyInterest> interest = new ArrayList<>();
        sweep.forEach(earning.outstanding(group, date), account -> interest.add(accrue(account, days, currency)));
        return accruals.record(context, group, "ACS", Gl.SAVINGS_INTEREST_EXPENSE, interest);
    }

    /** The ledger follows the rounded running total, so fractions carry over to the next day instead of getting lost. */
    private DailyInterest accrue(Account account, long days, Currency currency) {
        BigDecimal rate = SavingsInterest.rate(catalog.product(account.productCode()).rateTiers(), account.ledger());
        BigDecimal accrued = SavingsInterest.accrued(account.ledger(), rate, days);
        BigDecimal runningTotal = account.accruedInterest().add(accrued);
        return new DailyInterest(account.accountNo(), account.ledger(), rate, days, accrued, runningTotal,
                Rounding.round(runningTotal, currency), account.accruedPosted());
    }
}
