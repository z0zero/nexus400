package io.nexus400.reference.deposit;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Rounding;
import io.nexus400.reference.accrual.DailyInterest;
import io.nexus400.reference.accrual.InterestAccruals;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.deposit.DepositAccrualStore.Accruing;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.rules.CalendarRules;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Component;

/** Accrues deposit interest up to the next business date, with one journal per branch and currency. */
@Component
class TdAccrualStep implements BatchStep {

    private final Catalog catalog;
    private final DepositAccrualStore earning;
    private final InterestAccruals accruals;

    TdAccrualStep(Catalog catalog, DepositAccrualStore earning, InterestAccruals accruals) {
        this.catalog = catalog;
        this.earning = earning;
        this.accruals = accruals;
    }

    @Override
    public StepName name() {
        return StepName.TD_ACCRUAL;
    }

    @Override
    public List<Part> parts(BatchContext context) {
        return earning.groups();
    }

    @Override
    public Tally run(BatchContext context, Part group) {
        LocalDate until = CalendarRules.next(context.businessDate(), catalog.calendar());
        Currency currency = catalog.currency(group.currency());
        return accruals.record(context, group, "ACT", Gl.DEPOSIT_INTEREST_EXPENSE,
                earning.lockOutstanding(group, context.businessDate()).stream().map(deposit -> accrue(deposit, until, currency)).toList());
    }

    /** Always counted from the start of the cycle, so the interest of the days and the running total are the same. */
    private static DailyInterest accrue(Accruing deposit, LocalDate until, Currency currency) {
        BigDecimal accrued = deposit.cycle().accruedUntil(until);
        return new DailyInterest(deposit.accountNo(), deposit.principal(), deposit.rate(), deposit.cycle().daysUntil(until), accrued,
                accrued, Rounding.round(accrued, currency), deposit.posted());
    }
}
