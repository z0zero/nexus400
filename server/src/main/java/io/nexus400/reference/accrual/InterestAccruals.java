package io.nexus400.reference.accrual;

import io.nexus400.core.money.Money;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep.Part;
import io.nexus400.reference.batch.BatchStep.Tally;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.AccountStore.Accrual;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Records the daily interest of a branch and currency with one journal for all of its accounts. The row per account and date is the
 * marker that keeps a repeated step from accruing twice.
 */
@Repository
public class InterestAccruals {

    private final AccountStore accounts;
    private final LedgerPoster ledger;
    private final JdbcTemplate batch;

    InterestAccruals(AccountStore accounts, LedgerPoster ledger, JdbcTemplate batch) {
        this.accounts = accounts;
        this.ledger = ledger;
        this.batch = batch;
    }

    /** @param interest of accounts under lock that have no interest for the business date yet */
    public Tally record(BatchContext context, Part group, String txnCode, String expenseGl, List<DailyInterest> interest) {
        if (interest.isEmpty()) {
            return new Tally(0, 0);
        }
        BigDecimal delta = interest.stream().map(DailyInterest::postedDelta).reduce(Money.ZERO, BigDecimal::add);
        Optional<Posting> posting = ledger.post(context.journalHeader(), draft(txnCode, expenseGl, group, delta));
        insert(interest, context.businessDate(), posting.map(Posting::journalNo).orElse(null));
        accounts.saveAccruals(interest.stream()
                .map(entry -> new Accrual(entry.accountNo(), entry.runningTotal(), entry.posted())).toList());
        return new Tally(interest.size(), posting.isPresent() ? 1 : 0);
    }

    /**
     * Interest normally only grows. It shrinks when the sandbox moves the business day back to before the date up to which the
     * seed has accrued; the surplus then goes back to expense, so that GL 2100 still equals what the accounts show.
     */
    private JournalDraft draft(String txnCode, String expenseGl, Part group, BigDecimal delta) {
        boolean growing = delta.signum() >= 0;
        return ledger.draft(txnCode)
                .debitGl(growing ? expenseGl : Gl.INTEREST_PAYABLE, group.branch(), group.currency(), delta.abs())
                .creditGl(growing ? Gl.INTEREST_PAYABLE : expenseGl, group.branch(), group.currency(), delta.abs());
    }

    private void insert(List<DailyInterest> interest, LocalDate date, Long journalNo) {
        batch.batchUpdate("""
                        insert into interest_accrual (account_no, accrual_date, days, balance, rate, accrued, posted_delta, journal_no)
                        values (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                interest.stream().map(entry -> new Object[] {entry.accountNo(), date, entry.days(), entry.balance(), entry.rate(),
                        entry.accrued(), entry.postedDelta(), journalNo}).toList());
    }
}
