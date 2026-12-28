package io.nexus400.reference.batch;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Progress of batch runs. One run exists per kind and business date, however often it is restarted. */
@Repository
class BatchRunStore {

    /** Guards the whole run across the commits of its steps. */
    private static final long RUN_LOCK = 400_401L;

    /** @param step name of the step */
    record StepRecord(StepName step, String status, int itemCount, int journalCount) {
        boolean completed() {
            return "COMPLETED".equals(status);
        }
    }

    private final JdbcClient jdbc;

    BatchRunStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** False when another batch is running. The lock ends with the current transaction, also when the process dies. */
    boolean tryRunLock() {
        return jdbc.sql("select pg_try_advisory_xact_lock(?)").param(RUN_LOCK).query(Boolean.class).single();
    }

    Optional<BatchRun> find(BatchKind kind, LocalDate businessDate) {
        return jdbc.sql("select run_id, status, attempt_count from batch_run where kind = ? and business_date = ?")
                .params(kind.name(), businessDate)
                .query(BatchRun.class)
                .optional();
    }

    Set<BatchKind> completedKinds(LocalDate businessDate) {
        return Set.copyOf(jdbc.sql("select kind from batch_run where business_date = ? and status = 'COMPLETED'").param(businessDate)
                .query((row, number) -> BatchKind.valueOf(row.getString("kind")))
                .list());
    }

    /** Creates the run with its steps, or starts it once more. */
    BatchRun start(BatchKind kind, LocalDate businessDate, String userId) {
        BatchRun run = jdbc.sql("""
                        insert into batch_run (kind, business_date, started_by) values (?, ?, ?)
                        on conflict (kind, business_date) do update
                            set status = 'RUNNING', attempt_count = batch_run.attempt_count + 1, error_detail = null
                        returning run_id, status, attempt_count
                        """)
                .params(kind.name(), businessDate, userId)
                .query(BatchRun.class)
                .single();
        if (run.attemptCount() == 1) {
            List<StepName> steps = StepName.of(kind);
            for (int index = 0; index < steps.size(); index++) {
                jdbc.sql("insert into batch_step (run_id, step_no, step_name) values (?, ?, ?)")
                        .params(run.runId(), index + 1, steps.get(index).name()).update();
            }
        }
        return run;
    }

    /**
     * Keeps the run from being started again until the transaction ends.
     *
     * <p>The run lock belongs to another connection. When that one breaks, this server does not notice it and the next one may start
     * the run. From then on nothing of the earlier attempt may commit, or two servers would work on the same step.
     */
    void hold(BatchRun run) {
        int attempt = jdbc.sql("select attempt_count from batch_run where run_id = ? for update").param(run.runId())
                .query(Integer.class).single();
        if (attempt != run.attemptCount()) {
            throw new NxException(ErrorCode.BATCH_SEQUENCE, null, "Run " + run.runId() + " was started again elsewhere.");
        }
    }

    boolean completed(String runId, StepName step) {
        return steps(runId).stream().anyMatch(record -> record.step() == step && record.completed());
    }

    List<StepRecord> steps(String runId) {
        return jdbc.sql("""
                        select step_name as step, status, item_count, journal_count from batch_step where run_id = ? order by step_no
                        """)
                .param(runId)
                .query(StepRecord.class)
                .list();
    }

    void startStep(String runId, StepName step) {
        jdbc.sql("""
                        update batch_step set status = 'RUNNING', attempt_count = attempt_count + 1, started_at = clock_timestamp(),
                                              error_detail = null
                        where run_id = ? and step_name = ?
                        """)
                .params(runId, step.name()).update();
    }

    void addProgress(String runId, StepName step, BatchStep.Tally tally, boolean lastPart) {
        jdbc.sql("""
                        update batch_step
                        set item_count = item_count + :items, journal_count = journal_count + :journals,
                            status = case when :last then 'COMPLETED' else status end,
                            completed_at = case when :last then clock_timestamp() end
                        where run_id = :runId and step_name = :step
                        """)
                .param("items", tally.items())
                .param("journals", tally.journals())
                .param("last", lastPart)
                .param("runId", runId)
                .param("step", step.name())
                .update();
    }

    void complete(String runId) {
        jdbc.sql("update batch_run set status = 'COMPLETED', completed_at = clock_timestamp() where run_id = ?").param(runId).update();
    }

    void fail(String runId, StepName step, String detail) {
        jdbc.sql("update batch_step set status = 'FAILED', error_detail = ? where run_id = ? and step_name = ?")
                .params(detail, runId, step.name()).update();
        jdbc.sql("update batch_run set status = 'FAILED', error_detail = ? where run_id = ?").params(detail, runId).update();
    }

    /** Forgets a run whose start was refused, so that it looks as if it had never been requested. */
    void withdraw(String runId) {
        jdbc.sql("delete from batch_step where run_id = ?").param(runId).update();
        jdbc.sql("delete from batch_run where run_id = ?").param(runId).update();
    }
}
