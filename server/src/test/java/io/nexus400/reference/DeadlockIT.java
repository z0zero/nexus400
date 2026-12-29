package io.nexus400.reference;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static io.nexus400.support.Bank.transferPayload;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import io.nexus400.support.SandboxTest;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Real deadlocks against an opponent that takes locks in the wrong order. The opponent waits a minute before it looks for a
 * deadlock, the engine 200 ms, so PostgreSQL always picks the engine as victim.
 */
@SandboxTest
@Timeout(60)
class DeadlockIT {

    private static final String LOWER = "001400000001";
    private static final String HIGHER = "001400000002";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Database database;

    private final String key = Bank.newKey();
    private Connection opponent;
    private int opponentPid;

    @BeforeEach
    void connectOpponent() throws SQLException {
        bank.reset();
        opponent = database.administrator().getConnection();
        opponent.setAutoCommit(false);
        opponentPid = number("select pg_backend_pid()");
        run("set local deadlock_timeout = '1min'");
    }

    @AfterEach
    void disconnectOpponent() throws SQLException {
        opponent.rollback();
        opponent.close();
    }

    @Test
    void aDeadlockVictimIsRetriedAndSucceeds() throws Exception {
        lockAccount(HIGHER);
        CompletableFuture<CommandResult> transfer = transfer();
        awaitEngineBlocked();
        lockAccount(LOWER);
        opponent.rollback();

        CommandResult result = transfer.get(20, SECONDS);
        assertPosted(result);
        assertThat(result.attempts()).isEqualTo(2);
        assertThat(bank.ledger(LOWER)).isEqualTo("12400000.00");
        bank.assertReconciled();
    }

    @Test
    void theEngineGivesUpAfterTheConfiguredAttempts() throws Exception {
        lockAccount(HIGHER);
        CompletableFuture<CommandResult> transfer = transfer();
        awaitEngineBlocked();
        lockAccount(LOWER);
        awaitEngineBlocked();
        run("select 1 from business_day for update");
        awaitEngineBlocked();
        run("select pg_advisory_xact_lock(hashtextextended('" + key + "', 0))");

        CommandResult result = transfer.get(20, SECONDS);
        opponent.rollback();
        assertRefused(result, ErrorCode.CONCURRENCY_EXHAUSTED);
        assertThat(result.status()).isEqualTo(CommandStatus.FAILED);
        assertThat(result.attempts()).isEqualTo(3);
        assertThat(bank.ledger(LOWER)).isEqualTo("12500000.00");
        assertPosted(execute());
    }

    private CompletableFuture<CommandResult> transfer() {
        return CompletableFuture.supplyAsync(this::execute);
    }

    private CommandResult execute() {
        return bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, transferPayload(LOWER, HIGHER, "100000.00"));
    }

    /** Waits until some backend waits for a lock the opponent holds, or until the test timeout interrupts it. */
    private void awaitEngineBlocked() throws InterruptedException {
        while (jdbc.sql("select count(*) from pg_stat_activity where ? = any(pg_blocking_pids(pid))").param(opponentPid)
                .query(Long.class).single() == 0) {
            Thread.sleep(10);
        }
    }

    private void lockAccount(String accountNo) throws SQLException {
        try (PreparedStatement statement = opponent.prepareStatement("select 1 from account where account_no = ? for update")) {
            statement.setString(1, accountNo);
            statement.execute();
        }
    }

    private void run(String sql) throws SQLException {
        try (Statement statement = opponent.createStatement()) {
            statement.execute(sql);
        }
    }

    private int number(String sql) throws SQLException {
        try (Statement statement = opponent.createStatement(); ResultSet result = statement.executeQuery(sql)) {
            result.next();
            return result.getInt(1);
        }
    }
}
