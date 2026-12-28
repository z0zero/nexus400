package io.nexus400.reference.deposit;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Rounding;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.deposit.DepositAccrualStore.Accrued;
import io.nexus400.reference.deposit.DepositAccrualStore.Accruing;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.AccountStore.Accrual;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.rules.CalendarRules;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** Accrues deposit interest up to the next business date, with one journal per branch and currency. */
@Component
class TdAccrualStep implements BatchStep {

    private final Catalog catalog;
    private final AccountStore accounts;
    private final DepositAccrualStore accruals;
    private final LedgerPoster ledger;

    TdAccrualStep(Catalog catalog, AccountStore accounts, DepositAccrualStore accruals, LedgerPoster ledger) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.accruals = accruals;
        this.ledger = ledger;
    }

    @Override
    public StepName name() {
        return StepName.TD_ACCRUAL;
    }

    @Override
    public List<Part> parts(BatchContext context) {
        return accruals.groups();
    }

    @Override
    public Tally run(BatchContext context, Part group) {
        LocalDate until = CalendarRules.next(context.businessDate(), catalog.calendar());
        Currency currency = catalog.currency(group.currency());
        List<Accrued> accrued = accruals.lockPending(group, context.businessDate()).stream()
                .map(deposit -> accrue(deposit, until, currency)).toList();
        if (accrued.isEmpty()) {
            return new Tally(0, 0);
        }
        BigDecimal delta = accrued.stream().map(Accrued::delta).reduce(BigDecimal.ZERO, BigDecimal::add);
        Optional<Posting> posting = ledger.post(context.journalHeader(), draft(group, delta));
        accruals.record(accrued, context.businessDate(), posting.orElse(null));
        accounts.saveAccruals(accrued.stream()
                .map(accrual -> new Accrual(accrual.deposit().accountNo(), accrual.accrued(), accrual.posted())).toList());
        return new Tally(accrued.size(), posting.isPresent() ? 1 : 0);
    }

    private static Accrued accrue(Accruing deposit, LocalDate until, Currency currency) {
        BigDecimal accrued = deposit.cycle().accruedUntil(until);
        return new Accrued(deposit, deposit.cycle().daysUntil(until), accrued, Rounding.round(accrued, currency));
    }

    /**
     * Interest normally only grows. It shrinks when the sandbox moves the business day back to before the date up to which the
     * seed has accrued; the surplus then goes back to expense, so that GL 2100 still equals what the accounts show.
     */
    private JournalDraft draft(Part group, BigDecimal delta) {
        boolean growing = delta.signum() >= 0;
        String debit = growing ? Gl.DEPOSIT_INTEREST_EXPENSE : Gl.INTEREST_PAYABLE;
        String credit = growing ? Gl.INTEREST_PAYABLE : Gl.DEPOSIT_INTEREST_EXPENSE;
        return ledger.draft("ACT")
                .debitGl(debit, group.branch(), group.currency(), delta.abs())
                .creditGl(credit, group.branch(), group.currency(), delta.abs());
    }
}
