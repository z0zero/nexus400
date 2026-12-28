package io.nexus400.reference.batch;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

/** The mechanics of a batch: order, refusal, stop, resume and exclusion. Steps without implementation do nothing here. */
@SandboxTest
@Import(EmptySteps.class)
class BatchRunIT {

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private DataSource dataSource;
    @Autowired
    private SandboxControl sandbox;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult batch(String kind, String businessDate) {
        return bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", kind, "businessDate", businessDate));
    }

    private void closeTill() {
        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "100000000.00")));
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
        closeTill();
        assertCompleted(batch("EOD", "2026-01-30"));
        assertThat(day()).isEqualTo("2026-01-30 CLOSED");
        assertThat(jdbc.sql("select status from approval where approval_id = ?").param(pending).query(String.class).single())
                .isEqualTo("EXPIRED");
        assertRefused(bank.transfer("001400000001", "001400000002", "1.00"), ErrorCode.BUSINESS_DAY_CLOSED);

        assertRefused(batch("SOD", "2026-02-02"), ErrorCode.BATCH_SEQUENCE);
        assertCompleted(batch("EOM", "2026-01-30"));
        assertRefused(batch("EOY", "2026-01-30"), ErrorCode.BATCH_SEQUENCE);
        assertCompleted(batch("SOD", "2026-02-02"));
        assertThat(day()).isEqualTo("2026-02-02 OPEN");
        assertPosted(bank.transfer("001400000001", "001400000002", "1.00"));
        assertRefused(batch("EOD", "2026-01-30"), ErrorCode.BATCH_ALREADY_COMPLETED);
    }

    @Test
    void anOpenTillRefusesTheEndOfDayWithoutATrace() {
        CommandResult refused = batch("EOD", "2026-01-30");
        assertRefused(refused, ErrorCode.TILLS_STILL_OPEN);
        assertThat(refused.status()).isEqualTo(CommandStatus.REJECTED);
        assertThat(day()).isEqualTo("2026-01-30 OPEN");
        assertThat(bank.count("batch_run")).isZero();
    }

    @Test
    void theDateIsCheckedBeforeTheSequence() {
        assertRefused(batch("EOM", "2026-01-31"), ErrorCode.NOT_BUSINESS_DAY);
        assertRefused(batch("SOD", "2026-01-31"), ErrorCode.NOT_BUSINESS_DAY);
        assertRefused(batch("EOM", "2026-01-30"), ErrorCode.BATCH_SEQUENCE);
        assertRefused(bank.execute(OPERATOR, Operation.BATCH_RUN,
                Map.of("kind", "EOD", "businessDate", "2026-01-30", "failAtStep", "OPEN_DAY")), ErrorCode.VALIDATION_FAILED);
    }

    @Test
    void aStoppedRunResumesAtTheFailedStep() {
        closeTill();
        CommandResult stopped = bank.execute(OPERATOR, Operation.BATCH_RUN,
                Map.of("kind", "EOD", "businessDate", "2026-01-30", "failAtStep", "CLOSE_DAY"));
        assertRefused(stopped, ErrorCode.BATCH_STEP_FAILED);
        assertThat(stopped.status()).isEqualTo(CommandStatus.FAILED);
        assertThat(stopped.result().required("runStatus").stringValue()).isEqualTo("FAILED");
        assertThat(day()).isEqualTo("2026-01-30 CLOSING");

        CommandResult resumed = batch("EOD", "2026-01-30");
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
        closeTill();
        bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", "EOD", "businessDate", "2026-01-30", "failAtStep", "GL_SNAPSHOT"));
        jdbc.sql("update batch_step set status = 'RUNNING', error_detail = null where status = 'FAILED'").update();
        jdbc.sql("update batch_run set status = 'RUNNING', error_detail = null").update();
        try (Connection other = dataSource.getConnection(); Statement statement = other.createStatement()) {
            other.setAutoCommit(false);
            statement.execute("select pg_advisory_xact_lock(400401)");
            assertRefused(batch("EOD", "2026-01-30"), ErrorCode.BATCH_SEQUENCE);
            other.rollback();
        }
        assertCompleted(batch("EOD", "2026-01-30"));
        assertThat(jdbc.sql("select count(*) from recon_run").query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void everyClosingBatchKeepsTheBalancesOfThatMoment() {
        sandbox.reset(new SeedOverrides(LocalDate.of(2026, 12, 31), true));
        assertCompleted(batch("EOD", "2026-12-31"));
        assertCompleted(batch("EOM", "2026-12-31"));
        assertCompleted(batch("EOY", "2026-12-31"));
        assertThat(jdbc.sql("select batch_kind || ' ' || closing_balance from v_gl_snapshot where gl_code = '1020' order by batch_kind")
                .query(String.class).list()).containsExactly("EOD 0.00", "EOM 0.00", "EOY 0.00");
        assertThat(jdbc.sql("select sum(closing_balance) from v_gl_snapshot group by batch_kind, currency").query(BigDecimal.class).list())
                .isNotEmpty().allMatch(sum -> sum.signum() == 0);
    }

    @Test
    void onlyOneOfManySimultaneousRunsWorks() throws Exception {
        closeTill();
        List<CommandResult> results = Together.run(8, number -> batch("EOD", "2026-01-30"));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.COMPLETED)).hasSize(1);
        assertThat(results.stream().filter(result -> result.error() != null))
                .allSatisfy(result -> assertThat(result.error().code())
                        .isIn(ErrorCode.BATCH_SEQUENCE, ErrorCode.BATCH_ALREADY_COMPLETED));
        assertThat(jdbc.sql("select max(attempt_count) from batch_step").query(Integer.class).single()).isEqualTo(1);
    }

    @Test
    void noTransferCommitsAfterTheDayStartedToClose() throws Exception {
        closeTill();
        List<CommandResult> results = Together.run(12, number -> number == 0 ? batch("EOD", "2026-01-30")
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
