package io.nexus400.reference.loan;

import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.loan.Instalment.State;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Loans with their repayment plans. Both are protected by the lock of the loan account, so read them after taking that lock. */
@Repository
public class LoanStore {

    private static final String SELECT_INSTALMENTS = """
            select account_no, instalment_no as number, due_date, principal, interest, status as state, recognised_on
            from loan_instalment
            """;

    private final JdbcClient jdbc;

    LoanStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<Loan> find(String accountNo) {
        return jdbc.sql("""
                        select account_no, settlement_account_no, principal, rate, penalty_rate, term_months, start_date, payment, status
                        from loan where account_no = ?
                        """)
                .param(accountNo)
                .query(Loan.class)
                .optional();
    }

    public List<Instalment> instalments(String accountNo) {
        return jdbc.sql(SELECT_INSTALMENTS + "where account_no = ? order by instalment_no").param(accountNo).query(Instalment.class).list();
    }

    /** Instalments of all loans in a state with a due date up to the given one, ascending by loan and number. */
    public List<Instalment> instalments(State state, LocalDate dueUntil) {
        return jdbc.sql(SELECT_INSTALMENTS + "where status = ? and due_date <= ? order by account_no, instalment_no")
                .params(state.name(), dueUntil).query(Instalment.class).list();
    }

    /** Locks the loan and settlement accounts of all loans with such instalments, in one ascending order. */
    void lockAccounts(State state, LocalDate dueUntil) {
        jdbc.sql("""
                        with concerned as (
                            select l.account_no, l.settlement_account_no from loan l
                            where exists (select 1 from loan_instalment i
                                          where i.account_no = l.account_no and i.status = :state and i.due_date <= :dueUntil))
                        select account_no from account
                        where account_no in (select account_no from concerned union select settlement_account_no from concerned)
                        order by account_no
                        for no key update
                        """)
                .param("state", state.name())
                .param("dueUntil", dueUntil)
                .query(String.class)
                .list();
    }

    public void insert(Loan loan, List<Instalment> plan) {
        jdbc.sql("""
                        insert into loan (account_no, settlement_account_no, principal, rate, penalty_rate, term_months, start_date, payment,
                                          status)
                        values (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """)
                .params(loan.accountNo(), loan.settlementAccountNo(), loan.principal(), loan.rate(), loan.penaltyRate(),
                        loan.termMonths(), loan.startDate(), loan.payment(), loan.status().name())
                .update();
        plan.forEach(instalment -> jdbc.sql("""
                        insert into loan_instalment (account_no, instalment_no, due_date, principal, interest) values (?, ?, ?, ?, ?)
                        """)
                .params(loan.accountNo(), instalment.number(), instalment.dueDate(), instalment.principal(), instalment.interest())
                .update());
    }

    public void markDue(Instalment instalment, LocalDate businessDate) {
        jdbc.sql("update loan_instalment set status = 'DUE', recognised_on = ? where account_no = ? and instalment_no = ?")
                .params(businessDate, instalment.accountNo(), instalment.number())
                .update();
    }

    public void markPaid(Instalment instalment, BigDecimal penalty, Posting payment) {
        jdbc.sql("""
                        update loan_instalment set status = 'PAID', penalty = ?, paid_on = ?, paid_journal_no = ?
                        where account_no = ? and instalment_no = ?
                        """)
                .params(penalty, payment.header().businessDate(), payment.journalNo(), instalment.accountNo(), instalment.number())
                .update();
    }

    /** Closes the books of a loan that is repaid in full. What was still scheduled will never fall due. */
    public void payOff(String accountNo) {
        jdbc.sql("update loan_instalment set status = 'CANCELLED' where account_no = ? and status = 'SCHEDULED'").param(accountNo).update();
        jdbc.sql("update loan set status = 'PAID_OFF' where account_no = ?").param(accountNo).update();
    }
}
