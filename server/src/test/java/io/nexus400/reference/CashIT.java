package io.nexus400.reference;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.ledger.JournalHeader;
import io.nexus400.reference.ledger.LedgerPoster;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SandboxTest
class CashIT {

    private static final String ACCOUNT = "001400000003";

    @Autowired
    private Bank bank;
    @Autowired
    private LedgerPoster ledger;
    @Autowired
    private PlatformTransactionManager transactions;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult cash(Operation operation, String user, String amount) {
        return bank.execute(user, operation, Map.of("accountNo", ACCOUNT, "amount", amount));
    }

    private BigDecimal expectedCash(String user) {
        return jdbc.sql("select expected_amount from v_till where user_id = ? and till_status = 'OPEN'").param(user)
                .query(BigDecimal.class).single();
    }

    @Test
    void depositAndWithdrawalMoveAccountAndDrawer() {
        assertPosted(cash(Operation.CASH_DEPOSIT, TELLER, "250000.00"));
        assertPosted(cash(Operation.CASH_WITHDRAWAL, TELLER, "50000.00"));
        assertThat(bank.ledger(ACCOUNT)).isEqualTo("5800000.00");
        assertThat(expectedCash(TELLER)).isEqualTo("100200000.00");
        bank.assertReconciled();
    }

    @Test
    void cashNeedsAnOpenDrawerWithEnoughInIt() {
        CommandResult withoutDrawer = cash(Operation.CASH_WITHDRAWAL, "TELLER02", "50000.00");
        assertRefused(withoutDrawer, ErrorCode.TILL_NOT_OPEN);
        assertThat(withoutDrawer.error().field()).as("no field names the own till").isNull();
        CommandResult named = bank.execute(HEAD_TELLER, Operation.TILL_CLOSE, Map.of("tellerId", "TELLER02", "countedAmount", "0"));
        assertRefused(named, ErrorCode.TILL_NOT_OPEN);
        assertThat(named.error().field()).isEqualTo("tellerId");
        assertPosted(bank.execute("TELLER02", Operation.TILL_OPEN, Map.of("amount", "10000.00")));
        assertRefused(bank.execute("TELLER02", Operation.TILL_OPEN, Map.of("amount", "10000.00")), ErrorCode.TILL_ALREADY_OPEN);
        assertRefused(cash(Operation.CASH_WITHDRAWAL, "TELLER02", "50000.00"), ErrorCode.TILL_INSUFFICIENT_CASH);
        assertRefused(cash(Operation.CASH_DEPOSIT, TELLER, "100.50"), ErrorCode.AMOUNT_SCALE);
        bank.assertReconciled();
    }

    @Test
    void aCountingDifferenceIsBookedAndHasToBeExplained() {
        CommandResult closed = bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "99990000.00"));
        assertPosted(closed);
        assertThat(closed.result().required("tillDifference").stringValue()).isEqualTo("-10000.00");
        assertThat(jdbc.sql("select exception_type from v_exception where exception_id = ?")
                .param(closed.result().required("exceptionId").stringValue()).query(String.class).single()).isEqualTo("CASH_DIFFERENCE");
        bank.assertReconciled();
    }

    /** The services never write such a journal, but imported history could contain one. */
    @Test
    void cashWithoutADrawerCannotBeReversed() {
        JournalHeader header = new JournalHeader(LocalDate.of(2026, 1, 30), "001", Channel.TELLER, TELLER, null, Bank.newKey(), null, "test");
        Posting deposit = new TransactionTemplate(transactions).execute(transaction -> ledger.post(header, ledger.draft("DEP")
                .debitGl("1010", "001", "IDR", BigDecimal.TEN).creditGl("2400", "001", "IDR", BigDecimal.TEN)).orElseThrow());
        assertRefused(bank.execute(TELLER, Operation.REVERSAL, Map.of("reference", deposit.reference(), "reason", "Wrong account")),
                ErrorCode.NOT_REVERSIBLE);
    }

    @Test
    void aCashReversalGoesBackIntoTheSameDrawerWhileItIsOpen() {
        CommandResult first = cash(Operation.CASH_DEPOSIT, TELLER, "250000.00");
        CommandResult second = cash(Operation.CASH_DEPOSIT, TELLER, "30000.00");
        CommandResult request = bank.execute(TELLER, Operation.REVERSAL, Map.of("reference", first.reference(), "reason", "Wrong account"));
        assertPosted(bank.execute(HEAD_TELLER, Operation.APPROVE, Map.of("approvalId", request.approvalId())));
        assertThat(expectedCash(TELLER)).isEqualTo("100030000.00");

        CommandResult late = bank.execute(TELLER, Operation.REVERSAL, Map.of("reference", second.reference(), "reason", "Wrong account"));
        assertThat(late.status()).isEqualTo(CommandStatus.PENDING_APPROVAL);
        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "100030000.00")));
        assertRefused(bank.execute(HEAD_TELLER, Operation.APPROVE, Map.of("approvalId", late.approvalId())), ErrorCode.NOT_REVERSIBLE);
        bank.assertReconciled();
    }
}
