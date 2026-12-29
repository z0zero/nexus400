package io.nexus400.query.batch;

import io.nexus400.query.Filter;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.batch.BatchRunDetail.Step;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class BatchRunQueries {

    private static final PagedQuery<BatchRun> NEWEST_FIRST =
            new PagedQuery<>(BatchRun.class, BatchRun.COLUMNS, "v_batch_run", "started_at desc, run_id desc");

    private final ReadDatabase database;

    BatchRunQueries(ReadDatabase database) {
        this.database = database;
    }

    public PageResult<BatchRun> list(PageRequest page) {
        return database.read(jdbc -> NEWEST_FIRST.page(jdbc, new Filter(), page));
    }

    public Optional<BatchRunDetail> find(String runId) {
        return database.read(jdbc -> jdbc.sql("select " + BatchRun.COLUMNS + " from v_batch_run where run_id = ?")
                .param(runId)
                .query(BatchRun.class)
                .optional()
                .map(run -> new BatchRunDetail(run, steps(jdbc, runId))));
    }

    private static List<Step> steps(JdbcClient jdbc, String runId) {
        return jdbc.sql("""
                        select step_no, step_name as step, step_status as status, item_count, journal_count, attempt_count, started_at,
                               completed_at, error_detail
                        from v_batch_step where run_id = ? order by step_no
                        """)
                .param(runId)
                .query(Step.class)
                .list();
    }
}
