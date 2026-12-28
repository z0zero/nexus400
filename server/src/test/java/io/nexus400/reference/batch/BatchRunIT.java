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
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;

/** The mechanics of a batch: order, refusal, stop, resume and exclusion. Steps without implementation do nothing here. */
@SandboxTest
@Import(BatchRunIT.EmptySteps.class)
class BatchRunIT {

    @TestConfiguration(proxyBeanMethods = false)
    static class EmptySteps {

        @Bean
        @Primary
        BatchSteps completeSteps(ObjectProvider<BatchStep> implemented) {
            List<BatchStep> steps = new ArrayList<>(implemented.stream().toList());
            List<StepName> present = steps.stream().map(BatchStep::name).toList();
            Stream.of(StepName.values()).filter(name -> !present.contains(name)).forEach(name -> steps.add(new EmptyStep(name)));
            return new BatchSteps(steps);
        }
    }

    private record EmptyStep(StepName name) implements BatchStep {

        @Override
        public Tally run(BatchContext context, Part part) {
            return new Tally(0, 0);
        }
    }

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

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
                        where posted_at > (select completed_at from batch_step where step_name = 'PRECHECK')
                        """).query(Long.class).single()).isZero();
    }
}
