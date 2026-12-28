package io.nexus400.reference.payment;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.recon.ExceptionStore;
import io.nexus400.reference.recon.ExceptionStore.NewException;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;
import java.util.stream.Stream;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Payments that meet at the same account, limit, virtual account or exception. */
@SandboxTest
@Timeout(120)
class PaymentConcurrencyIT {

    private static final String PAYER = "001400000001";
    private static final String SMALL = "001400000005";
    private static final String RECEIVER = "001400000003";
    private static final String VIRTUAL_ACCOUNT = "88001000000001";

    @Autowired
    private Bank bank;
    @Autowired
    private ExceptionStore exceptions;
    @Autowired
    private DataSource dataSource;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private static long posted(List<CommandResult> results) {
        return results.stream().filter(result -> result.status() == CommandStatus.POSTED).count();
    }

    private static List<ErrorCode> errors(List<CommandResult> results) {
        return results.stream().filter(result -> result.error() != null).map(result -> result.error().code()).toList();
    }

    private static Map<String, String> bill(String from, String amount) {
        return Map.of("billerCode", "PWR01", "billReference", "INV-7", "fromAccountNo", from, "amount", amount);
    }

    private static Map<String, String> virtualAccount(String vaNo, String from, String amount) {
        return Map.of("vaNo", vaNo, "fromAccountNo", from, "amount", amount);
    }

    private static Map<String, String> incoming(String toAccountNo, String amount) {
        return Map.of("rail", "BIFAST", "toAccountNo", toAccountNo, "amount", amount, "senderBank", "SYNBANK",
                "senderName", "Synthetic Sender");
    }

    /** The balance would pay for five withdrawals of 2500000, the daily limit of 10000000 for four. */
    @Test
    void theDailyLimitHoldsForSimultaneousWithdrawals() throws Exception {
        List<CommandResult> results = Together.run(16, number -> bank.executeOn(Channel.ATM, Operation.ATM_WITHDRAWAL, Bank.newKey(),
                Map.of("accountNo", PAYER, "amount", "2500000", "terminalId", "SYN-ATM-" + number)));
        assertThat(posted(results)).isEqualTo(4);
        assertThat(errors(results)).hasSize(12).containsOnly(ErrorCode.LIMIT_DAILY_EXCEEDED);
        assertThat(bank.ledger(PAYER)).isEqualTo("2500000.00");
        bank.assertReconciled();
    }

    /** Bill and fee take 100000 together, so a balance of 1000000 pays for ten. */
    @Test
    void simultaneousBillsCannotOverdrawByTheirFees() throws Exception {
        List<CommandResult> results = Together.run(24, number -> bank.execute(TELLER, Operation.BILL_PAYMENT, bill(SMALL, "97500")));
        assertThat(posted(results)).isEqualTo(10);
        assertThat(errors(results)).hasSize(14).containsOnly(ErrorCode.INSUFFICIENT_FUNDS);
        assertThat(bank.ledger(SMALL)).isEqualTo("0.00");
        bank.assertReconciled();
    }

    /** All ways of paying at once, in both directions. An attempt that had to be repeated would mean that the lock order is broken. */
    @Test
    void crossingPaymentsOfEveryKindNeitherBlockNorLoseMoney() throws Exception {
        List<String> accounts = List.of(PAYER, "001410000001", "002400000001", "003410000001");
        List<CommandResult> results = Together.run(16, seed -> {
            Random random = new Random(seed);
            return Stream.generate(() -> {
                String from = accounts.get(random.nextInt(4));
                String other = accounts.get(random.nextInt(4));
                String amount = String.valueOf(1 + random.nextInt(90_000));
                return switch (seed % 8) {
                    case 0 -> bank.executeOn(Channel.WEB, Operation.VA_PAYMENT, Bank.newKey(),
                            virtualAccount(VIRTUAL_ACCOUNT, from, amount));
                    case 1 -> bank.executeOn(Channel.MOBILE, Operation.VA_PAYMENT, Bank.newKey(),
                            virtualAccount("88003000000001", from, amount));
                    case 2 -> bank.executeOn(Channel.WEB, Operation.BILL_PAYMENT, Bank.newKey(), bill(from, amount));
                    case 3 -> bank.executeOn(Channel.RAIL, Operation.INCOMING_CREDIT, Bank.newKey(), incoming(other, amount));
                    case 4 -> payroll(from, amount);
                    case 5 -> bank.executeOn(Channel.MOBILE, Operation.QRIS_PAYMENT, Bank.newKey(),
                            Map.of("merchantId", "QR0001", "fromAccountNo", from, "amount", amount));
                    case 6 -> bank.executeOn(Channel.ATM, Operation.ATM_WITHDRAWAL, Bank.newKey(),
                            Map.of("accountNo", from, "amount", amount, "terminalId", "SYN-ATM-01"));
                    default -> bank.transfer(from, other, amount);
                };
            }).limit(12).toList();
        }).stream().flatMap(List::stream).toList();

        assertThat(results).allSatisfy(result -> assertThat(result.attempts()).as("%s", result).isEqualTo(1));
        assertThat(errors(results)).isSubsetOf(ErrorCode.SAME_ACCOUNT);
        assertThat(jdbc.sql("""
                        select count(*)
                        from (select balance_after - lag(balance_after) over (partition by account_no order by journal_no, line_no)
                                         - case dr_cr when 'C' then amount else -amount end as gap
                              from journal_line where account_no is not null and gl_code <> '1200') steps
                        where gap <> 0
                        """).query(Long.class).single()).as("balances follow the journal numbers").isZero();
        bank.assertReconciled();
    }

    private CommandResult payroll(String from, String amount) {
        CommandResult request = bank.execute("BACKOFC01", Operation.PAYROLL_BATCH, Map.of("fromAccountNo", from, "batchName", "January",
                "lines", List.of(Map.of("accountNo", RECEIVER, "amount", amount), Map.of("accountNo", SMALL, "amount", amount))));
        return bank.approve("BACKOFC02", request);
    }

    @Test
    void aVirtualAccountClosedWhileThePaymentWaitsTakesNoMoney() throws Exception {
        CommandResult refused = overtaken(List.of("select 1 from account where account_no = '001410000001' for update",
                        "update virtual_account set status = 'CLOSED' where va_no = '88001000000001'"),
                () -> bank.execute(TELLER, Operation.VA_PAYMENT, virtualAccount(VIRTUAL_ACCOUNT, PAYER, "1000")));
        assertRefused(refused, ErrorCode.VA_NOT_FOUND);
        assertThat(bank.ledger(PAYER)).isEqualTo("12500000.00");
    }

    @Test
    void aCreditForAnAccountThatJustBecameDormantWaitsInSuspense() throws Exception {
        CommandResult received = overtaken(List.of("update account set status = 'DORMANT' where account_no = '001400000003'"),
                () -> bank.executeOn(Channel.RAIL, Operation.INCOMING_CREDIT, Bank.newKey(), incoming(RECEIVER, "1000")));
        assertPosted(received);
        assertThat(jdbc.sql("select reason from v_suspense").query(String.class).single()).isEqualTo("ACCOUNT_DORMANT");
        assertThat(bank.ledger(RECEIVER)).isEqualTo("5600000.00");
        bank.assertReconciled();
    }

    /** The contradiction is seen open at first. Its lock comes last, and by then somebody has found that the settlement was right. */
    @Test
    void aSettlementIsKeptWhenItsContradictionIsClosedMeanwhile() throws Exception {
        assertPosted(bank.execute(TELLER, Operation.EXTERNAL_TRANSFER, Map.of("rail", "BIFAST", "fromAccountNo", PAYER, "toBank", "SYNBANK",
                "toAccountNo", "7000000001", "beneficiaryName", "Synthetic Payee", "amount", "100000")));
        exceptions.open(new NewException("RAIL_MISMATCH", LocalDate.of(2026, 1, 30), "000", new BigDecimal("100000.00"), "IDR", "PO1",
                "Order is SETTLED.", "RAIL_MISMATCH:PO1"));
        CommandResult request = bank.execute("BACKOFC01", Operation.ORDER_RESOLVE, Map.of("orderId", "PO1", "outcome", "REJECTED"));
        long journals = bank.count("journal");

        CommandResult refused = overtaken(List.of("""
                update exception_item set status = 'RESOLVED', resolved_by = 'BACKOFC02', resolved_at = now() where source_ref = 'PO1'
                """), () -> bank.approve("BACKOFC02", request));
        assertRefused(refused, ErrorCode.ORDER_NOT_IN_DOUBT);
        assertThat(bank.count("journal")).isEqualTo(journals);
        assertThat(bank.ledger(PAYER)).isEqualTo("12397500.00");
        bank.assertReconciled();
    }

    /** Runs the command while another transaction has made the changes, and commits them as soon as the command waits for it. */
    private CommandResult overtaken(List<String> changes, Supplier<CommandResult> command) throws Exception {
        try (Connection opponent = dataSource.getConnection(); Statement statement = opponent.createStatement()) {
            opponent.setAutoCommit(false);
            for (String change : changes) {
                statement.execute(change);
            }
            int opponentPid = pid(statement);
            CompletableFuture<CommandResult> running = CompletableFuture.supplyAsync(command);
            while (jdbc.sql("select count(*) from pg_stat_activity where ? = any(pg_blocking_pids(pid))").param(opponentPid)
                    .query(Long.class).single() == 0) {
                assertThat(running).as("the command does not wait").isNotDone();
            }
            opponent.commit();
            return running.get(20, SECONDS);
        }
    }

    private static int pid(Statement statement) throws SQLException {
        try (ResultSet result = statement.executeQuery("select pg_backend_pid()")) {
            result.next();
            return result.getInt(1);
        }
    }
}
