package io.nexus400.reference.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.platform.LostConnection;
import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import io.nexus400.support.SandboxTest;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Whoever loses the connection cannot tell whether the work was committed, and must not claim that it was not. */
@SandboxTest
@ExtendWith(OutputCaptureExtension.class)
class LostConnectionIT {

    private static final String FROM = "001400000001";
    private static final Map<String, String> TRANSFER = Bank.transferPayload(FROM, "001400000002", "500000.00");

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Database database;
    @Autowired
    private DataSource dataSource;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @AfterEach
    void removeTrigger() {
        JdbcClient.create(database.owner()).sql("drop function if exists test_end_session() cascade").update();
    }

    /** PostgreSQL runs a deferred trigger while it commits, so the session ends in the middle of the commit. */
    @Test
    void aSessionThatEndsDuringTheCommitHasAnUnknownOutcome() {
        endSession("create constraint trigger test_end_session after insert on journal deferrable initially deferred");
        String key = Bank.newKey();
        BigDecimal before = bank.ledger(FROM);

        assertUnknown(bank.execute(Bank.TELLER, Operation.TRANSFER_INTERNAL, key, TRANSFER));

        removeTrigger();
        assertThat(bank.ledger(FROM)).isEqualByComparingTo(before);
        assertPostsOnce(key, before);
    }

    private void endSession(String trigger) {
        JdbcClient owner = JdbcClient.create(database.owner());
        owner.sql("""
                create function test_end_session() returns trigger language plpgsql as
                $$ begin perform pg_terminate_backend(pg_backend_pid()); return null; end $$""").update();
        owner.sql(trigger + " for each row execute function test_end_session()").update();
    }

    /** The driver would repeat the values of the statement in its message, and the pool logs that. */
    @ParameterizedTest
    @ValueSource(strings = {"insert on journal_line", "update on account"})
    void aLostConnectionPutsNoValueOfTheCommandIntoTheLog(String event, CapturedOutput output) {
        endSession("create trigger test_end_session after " + event);

        assertUnknown(bank.execute(Bank.TELLER, Operation.TRANSFER_INTERNAL, Bank.newKey(), Bank.transferPayload(FROM, "001400000002", "123456.00")));

        assertThat(output).contains("marked as broken").doesNotContain(FROM, "001400000002", "123456");
    }

    @Test
    void aSessionThatIsEndedWhileItWaitsHasAnUnknownOutcome() throws Exception {
        String key = Bank.newKey();
        BigDecimal before = bank.ledger(FROM);
        try (Connection opponent = dataSource.getConnection(); Statement statement = opponent.createStatement()) {
            opponent.setAutoCommit(false);
            statement.execute("select 1 from account where account_no = '" + FROM + "' for update");
            CompletableFuture<CommandResult> command = CompletableFuture.supplyAsync(
                    () -> bank.execute(Bank.TELLER, Operation.TRANSFER_INTERNAL, key, TRANSFER));
            jdbc.sql("select pg_terminate_backend(:pid)").param("pid", waitingSession()).query(Boolean.class).single();
            assertUnknown(command.get(20, TimeUnit.SECONDS));
            opponent.rollback();
        }
        assertPostsOnce(key, before);
    }

    private int waitingSession() throws InterruptedException {
        for (int attempt = 0; attempt < 200; attempt++) {
            Optional<Integer> pid = jdbc.sql("""
                    select pid from pg_stat_activity
                    where datname = current_database() and wait_event_type = 'Lock' and query ilike '%account%'""").query(Integer.class).optional();
            if (pid.isPresent()) {
                return pid.get();
            }
            Thread.sleep(25);
        }
        throw new AssertionError("The command never waited for the account.");
    }

    /** Without a limit a frozen database would hold the command, its connection and its worker for ever. */
    @Test
    void aDatabaseThatFallsSilentHasALimitAndAnUnknownOutcome() throws Exception {
        try (Connection connection = dataSource.getConnection(); Statement statement = connection.createStatement()) {
            assertThat(connection.getNetworkTimeout()).isEqualTo(120_000);
            connection.setNetworkTimeout(Runnable::run, 200);
            assertThatExceptionOfType(SQLException.class).isThrownBy(() -> statement.execute("select pg_sleep(5)"))
                    .matches(LostConnection::leavesOutcomeOpen, "leaves the outcome open");
        }
    }

    private static void assertUnknown(CommandResult result) {
        assertThat(result.error()).isNotNull();
        assertThat(result.error().code()).isEqualTo(ErrorCode.OUTCOME_UNKNOWN);
        assertThat(result.reference()).isNull();
    }

    /** The advice of the contract: the same request under the same key. */
    private void assertPostsOnce(String key, BigDecimal before) {
        CommandResult first = bank.execute(Bank.TELLER, Operation.TRANSFER_INTERNAL, key, TRANSFER);
        Bank.assertPosted(first);
        assertThat(bank.execute(Bank.TELLER, Operation.TRANSFER_INTERNAL, key, TRANSFER).reference()).isEqualTo(first.reference());
        assertThat(bank.ledger(FROM)).isEqualByComparingTo(before.subtract(new BigDecimal("500000")));
        bank.assertReconciled();
    }
}
