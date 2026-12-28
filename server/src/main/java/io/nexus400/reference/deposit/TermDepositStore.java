package io.nexus400.reference.deposit;

import io.nexus400.reference.deposit.TermDeposit.Instruction;
import io.nexus400.reference.deposit.TermDeposit.Status;
import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Term deposits. A deposit is protected by the lock of its account, so read it after taking that lock. */
@Repository
public class TermDepositStore {

    private static final String SELECT = """
            select account_no, linked_account_no, principal, rate, term_months, start_date, maturity_date, instruction, status
            from term_deposit
            """;

    private final JdbcClient jdbc;

    TermDepositStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<TermDeposit> find(String accountNo) {
        return jdbc.sql(SELECT + "where account_no = ?").param(accountNo).query(TermDeposit.class).optional();
    }

    /** Active deposits whose maturity date has come, ascending by account. */
    public List<TermDeposit> maturing(LocalDate businessDate) {
        return jdbc.sql(SELECT + "where status = 'ACTIVE' and maturity_date <= ? order by account_no").param(businessDate)
                .query(TermDeposit.class).list();
    }

    public void insert(TermDeposit deposit) {
        jdbc.sql("""
                        insert into term_deposit (account_no, linked_account_no, principal, rate, term_months, start_date, maturity_date,
                                                  instruction, status)
                        values (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """)
                .params(deposit.accountNo(), deposit.linkedAccountNo(), deposit.principal(), deposit.rate(), deposit.termMonths(),
                        deposit.startDate(), deposit.maturityDate(), deposit.instruction().name(), deposit.status().name())
                .update();
    }

    public void changeInstruction(String accountNo, Instruction instruction) {
        jdbc.sql("update term_deposit set instruction = ? where account_no = ?").params(instruction.name(), accountNo).update();
    }

    /** @param status MATURED or BROKEN */
    public void end(String accountNo, Status status) {
        jdbc.sql("update term_deposit set status = ? where account_no = ?").params(status.name(), accountNo).update();
    }

    public void rollOver(TermDeposit next) {
        jdbc.sql("""
                        update term_deposit
                        set principal = ?, rate = ?, term_months = ?, start_date = ?, maturity_date = ?, rollover_count = rollover_count + 1
                        where account_no = ?
                        """)
                .params(next.principal(), next.rate(), next.termMonths(), next.startDate(), next.maturityDate(), next.accountNo())
                .update();
    }

    /**
     * Writes the marker of a finished cycle. The primary key refuses a second one for the same maturity date.
     *
     * @param interest the journal that paid the interest, or null when there was none
     */
    public void recordCycle(TermDeposit finished, LocalDate processedOn, BigDecimal gross, BigDecimal tax, Posting interest) {
        jdbc.sql("""
                        insert into term_deposit_cycle (account_no, maturity_date, processed_on, instruction, gross, tax, journal_no)
                        values (?, ?, ?, ?, ?, ?, ?)
                        """)
                .params(finished.accountNo(), finished.maturityDate(), processedOn, finished.instruction().name(), gross, tax,
                        interest == null ? null : interest.journalNo())
                .update();
    }
}
