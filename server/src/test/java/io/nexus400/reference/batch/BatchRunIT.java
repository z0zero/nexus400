package io.nexus400.reference.batch;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** The mechanics of a batch: order, refusal, stop, resume and exclusion. */
@SandboxTest
class BatchRunIT {

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private DataSource dataSource;
    @Autowired
    private Database database;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private static void assertCompleted(CommandResult result) {
        assertThat(result.status()).as("%s", result).isEqualTo(CommandStatus.COMPLETED);
        assertThat(result.result().required("runStatus").stringValue()).isEqualTo("COMPLETED");
    }

    private String day() {
        return jdbc.sql("select business_date || ' ' || state from business_day").query(String.class).single();
    }

    @Test
    void aMonthEndIsClosedAndTheNextDayOpened() {
        String pending = bank.execute(TELLER, Operation.REVERSAL, Map.of("reference", "NX40013", "reason", "Too late")).approvalId();
        bank.closeSeededTill();
        assertCompleted(bank.batch("EOD", "2026-01-30"));
        assertThat(day()).isEqualTo("2026-01-30 CLOSED");
        assertThat(jdbc.sql("select status from approval where approval_id = ?").param(pending).query(String.class).single())
                .isEqualTo("EXPIRED");
        assertRefused(bank.transfer("001400000001", "001400000002", "1.00"), ErrorCode.BUSINESS_DAY_CLOSED);

        assertRefused(bank.batch("SOD", "2026-02-02"), ErrorCode.BATCH_SEQUENCE);
        assertCompleted(bank.batch("EOM", "2026-01-30"));
        assertRefused(bank.batch("EOY", "2026-01-30"), ErrorCode.BATCH_SEQUENCE);
        assertCompleted(bank.batch("SOD", "2026-02-02"));
        assertThat(day()).isEqualTo("2026-02-02 OPEN");
        assertPosted(bank.transfer("001400000001", "001400000002", "1.00"));
        assertRefused(bank.batch("EOD", "2026-01-30"), ErrorCode.BATCH_ALREADY_COMPLETED);
    }

    /** A start of day belongs to the day it opens, even when it stops before the bank has moved there. */
    @Test
    void aRunIsAnsweredAndAuditedOnItsOwnDate() {
        bank.closeSeededTill();
        assertCompleted(bank.batch("EOD", "2026-01-30"));
        assertCompleted(bank.batch("EOM", "2026-01-30"));
        assertThat(bank.batch("SOD", "2026-02-03").businessDate()).as("a refusal happens today").isEqualTo("2026-01-30");
        assertThat(audited()).isEqualTo("2026-01-30 false");

        assertThat(bank.batchFailingAt("PRECHECK", "SOD", "2026-02-02").businessDate()).isEqualTo("2026-02-02");
        assertThat(audited()).isEqualTo("2026-02-02 false");
        assertThat(bank.batch("SOD", "2026-02-02").businessDate()).isEqualTo("2026-02-02");
        assertThat(audited()).isEqualTo("2026-02-02 false");
    }

    @Test
    void aRepeatedRunKeepsItsDateAndIsAuditedToday() {
        bank.closeSeededTill();
        assertCompleted(bank.batch("EOD", "2026-01-30"));
        Map<String, String> endOfMonth = Map.of("kind", "EOM", "businessDate", "2026-01-30");
        String key = Bank.newKey();
        assertCompleted(bank.execute(OPERATOR, Operation.BATCH_RUN, key, endOfMonth));
        assertCompleted(bank.batch("SOD", "2026-02-02"));
        CommandResult replay = bank.execute(OPERATOR, Operation.BATCH_RUN, key, endOfMonth);
        assertThat(replay.replayed()).isTrue();
        assertThat(replay.businessDate()).isEqualTo("2026-01-30");
        assertThat(audited()).isEqualTo("2026-02-02 true");
    }

    private String audited() {
        return jdbc.sql("select business_date || ' ' || replayed from audit_log order by audit_no desc fetch first 1 rows only")
                .query(String.class).single();
    }

    @Test
    void anOpenTillRefusesTheEndOfDayWithoutATrace() {
        CommandResult refused = bank.batch("EOD", "2026-01-30");
        assertRefused(refused, ErrorCode.TILLS_STILL_OPEN);
        assertThat(refused.status()).isEqualTo(CommandStatus.REJECTED);
        assertThat(day()).isEqualTo("2026-01-30 OPEN");
        assertThat(bank.count("batch_run")).isZero();
    }

    @Test
    void theDateIsCheckedBeforeTheSequence() {
        assertRefused(bank.batch("EOM", "2026-01-31"), ErrorCode.NOT_BUSINESS_DAY);
        assertRefused(bank.batch("SOD", "2026-01-31"), ErrorCode.NOT_BUSINESS_DAY);
        assertRefused(bank.batch("EOM", "2026-01-30"), ErrorCode.BATCH_SEQUENCE);
        assertRefused(bank.execute(OPERATOR, Operation.BATCH_RUN,
                Map.of("kind", "EOD", "businessDate", "2026-01-30", "failAtStep", "OPEN_DAY")), ErrorCode.VALIDATION_FAILED);
    }

    @Test
    void aStoppedRunResumesAtTheFailedStep() {
        bank.closeSeededTill();
        CommandResult stopped = bank.batchFailingAt("CLOSE_DAY", "EOD", "2026-01-30");
        assertThat(stopped.status()).isEqualTo(CommandStatus.FAILED);
        assertThat(stopped.result().required("runStatus").stringValue()).isEqualTo("FAILED");
        assertThat(day()).isEqualTo("2026-01-30 CLOSING");

        CommandResult resumed = bank.batch("EOD", "2026-01-30");
        assertCompleted(resumed);
        assertThat(resumed.result().required("runId")).isEqualTo(stopped.result().required("runId"));
        assertThat(day()).isEqualTo("2026-01-30 CLOSED");
        assertThat(jdbc.sql("select step_name || ' ' || attempt_count from batch_step where attempt_count <> 1").query(String.class).list())
                .containsExactly("CLOSE_DAY 2");
        assertThat(jdbc.sql("select attempt_count from batch_run").query(Integer.class).single()).isEqualTo(2);
    }

    /** What the database looks like after the process died: its locks are gone, the run still says RUNNING. */
    @Test
    void aRunLeftBehindByADeadProcessIsResumed() throws SQLException {
        bank.closeSeededTill();
        bank.batchFailingAt("GL_SNAPSHOT", "EOD", "2026-01-30");
        JdbcClient crash = database.withoutTriggers();
        crash.sql("update batch_step set status = 'RUNNING', error_detail = null where status = 'FAILED'").update();
        crash.sql("update batch_run set status = 'RUNNING', error_detail = null").update();
        try (Connection other = dataSource.getConnection(); Statement statement = other.createStatement()) {
            other.setAutoCommit(false);
            statement.execute("select pg_advisory_xact_lock(400401)");
            assertRefused(bank.batch("EOD", "2026-01-30"), ErrorCode.BATCH_SEQUENCE);
            other.rollback();
        }
        assertCompleted(bank.batch("EOD", "2026-01-30"));
        assertThat(jdbc.sql("select count(*) from recon_run").query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void everyClosingBatchKeepsTheBalancesOfThatMoment() {
        bank.startOn("2026-12-31");
        assertCompleted(bank.batch("EOD", "2026-12-31"));
        assertCompleted(bank.batch("EOM", "2026-12-31"));
        assertCompleted(bank.batch("EOY", "2026-12-31"));
        assertThat(jdbc.sql("select batch_kind || ' ' || closing_balance from v_gl_snapshot where gl_code = '1020' order by batch_kind")
                .query(String.class).list()).as("a balance of zero is not kept").isEmpty();
        assertThat(jdbc.sql("select batch_kind || ' ' || closing_balance from v_gl_snapshot where gl_code = '1130' order by batch_kind")
                .query(String.class).list()).containsExactly("EOD 50000000000.00", "EOM 50000000000.00", "EOY 50000000000.00");
        assertThat(jdbc.sql("select sum(closing_balance) from v_gl_snapshot group by batch_kind, currency").query(BigDecimal.class).list())
                .isNotEmpty().allMatch(sum -> sum.signum() == 0);
    }

    @Test
    void onlyOneOfManySimultaneousRunsWorks() throws Exception {
        bank.closeSeededTill();
        List<CommandResult> results = Together.run(8, number -> bank.batch("EOD", "2026-01-30"));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.COMPLETED)).hasSize(1);
        assertThat(results.stream().filter(result -> result.error() != null))
                .allSatisfy(result -> assertThat(result.error().code())
                        .isIn(ErrorCode.BATCH_SEQUENCE, ErrorCode.BATCH_ALREADY_COMPLETED));
        assertThat(jdbc.sql("select max(attempt_count) from batch_step").query(Integer.class).single()).isEqualTo(1);
    }

    /** Otherwise a bank that is always busy could never end its day. */
    @Test
    void aNewPostingDoesNotOvertakeTheWaitingEndOfDay() throws Exception {
        bank.closeSeededTill();
        CompletableFuture<CommandResult> endOfDay;
        CompletableFuture<CommandResult> transfer;
        try (Connection posting = dataSource.getConnection(); Statement statement = posting.createStatement()) {
            posting.setAutoCommit(false);
            statement.execute("select 1 from business_day for share");
            endOfDay = CompletableFuture.supplyAsync(() -> bank.batch("EOD", "2026-01-30"));
            await().until(() -> waitingForLocks() == 1);
            transfer = CompletableFuture.supplyAsync(() -> bank.transfer("001400000001", "001400000002", "1.00"));
            await().until(() -> transfer.isDone() || waitingForLocks() == 2);
            posting.rollback();
        }
        assertCompleted(endOfDay.get(30, TimeUnit.SECONDS));
        assertRefused(transfer.get(30, TimeUnit.SECONDS), ErrorCode.BUSINESS_DAY_CLOSED);
    }

    private long waitingForLocks() {
        return jdbc.sql("select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")
                .query(Long.class).single();
    }

    @Test
    void noTransferCommitsAfterTheDayStartedToClose() throws Exception {
        bank.closeSeededTill();
        List<CommandResult> results = Together.run(12, number -> number == 0 ? bank.batch("EOD", "2026-01-30")
                : bank.transfer("001400000001", "001400000002", "1.00"));
        assertCompleted(results.getFirst());
        assertThat(results.stream().skip(1)).allSatisfy(result ->
                assertThat(result.error() == null || result.error().code() == ErrorCode.BUSINESS_DAY_CLOSED).as("%s", result).isTrue());
        assertThat(jdbc.sql("""
                        select count(*) from journal
                        where txn_code = 'TRF' and posted_at > (select completed_at from batch_step where step_name = 'PRECHECK')
                        """).query(Long.class).single()).isZero();
    }
}
