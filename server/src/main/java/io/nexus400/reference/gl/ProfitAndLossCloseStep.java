package io.nexus400.reference.gl;

import io.nexus400.core.money.Money;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.ledger.Gl;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Moves the result of the year to retained earnings, with one journal per branch and currency. */
@Component
class ProfitAndLossCloseStep implements BatchStep {

    /** @param balance debit minus credit */
    private record Balance(String gl, BigDecimal balance) {
    }

    private static final String RESULT_LINES = """
            from journal_line l join gl_account g on g.code = l.gl_code
            where g.gl_class in ('INCOME', 'EXPENSE')
            """;
    private static final String NET = "sum(case l.dr_cr when 'D' then l.amount else -l.amount end)";

    private final JdbcClient jdbc;
    private final LedgerPoster ledger;

    ProfitAndLossCloseStep(JdbcClient jdbc, LedgerPoster ledger) {
        this.jdbc = jdbc;
        this.ledger = ledger;
    }

    @Override
    public StepName name() {
        return StepName.PL_CLOSE;
    }

    @Override
    public List<Part> parts(BatchContext context) {
        return jdbc.sql("select l.branch_code as branch, l.currency " + RESULT_LINES
                        + " group by l.branch_code, l.currency order by l.branch_code, l.currency")
                .query(Part.class)
                .list();
    }

    /** A closed position has no balance left, so a repetition finds nothing and the unique marker is only the last resort. */
    @Override
    public Tally run(BatchContext context, Part position) {
        List<Balance> balances = balances(position);
        Optional<Posting> posting = ledger.post(context.journalHeader(), draft(position, balances));
        posting.ifPresent(journal -> insertMarker(context.businessDate(), position, journal.journalNo()));
        return new Tally(balances.size(), posting.isPresent() ? 1 : 0);
    }

    /** Income before expense, each ascending by GL. */
    private List<Balance> balances(Part position) {
        return jdbc.sql("select l.gl_code as gl, " + NET + " as balance " + RESULT_LINES
                        + " and l.branch_code = ? and l.currency = ? group by g.gl_class, l.gl_code having " + NET + " <> 0"
                        + " order by case g.gl_class when 'INCOME' then 1 else 2 end, l.gl_code")
                .params(position.branch(), position.currency())
                .query(Balance.class)
                .list();
    }

    private JournalDraft draft(Part position, List<Balance> balances) {
        JournalDraft draft = ledger.draft("YEC");
        balances.forEach(entry -> clear(draft, entry.gl(), position, entry.balance()));
        BigDecimal result = balances.stream().map(Balance::balance).reduce(Money.ZERO, BigDecimal::add);
        clear(draft, Gl.RETAINED_EARNINGS, position, result.negate());
        return draft;
    }

    /** Posts the opposite of a balance. */
    private static void clear(JournalDraft draft, String gl, Part position, BigDecimal balance) {
        if (balance.signum() > 0) {
            draft.creditGl(gl, position.branch(), position.currency(), balance);
        } else {
            draft.debitGl(gl, position.branch(), position.currency(), balance.negate());
        }
    }

    private void insertMarker(LocalDate businessDate, Part position, long journalNo) {
        jdbc.sql("insert into year_end_close (business_date, branch_code, currency, journal_no) values (?, ?, ?, ?)")
                .params(businessDate, position.branch(), position.currency(), journalNo)
                .update();
    }
}
