package io.nexus400.reference.closing;

import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Keeps the closing balance of every GL position that has one. */
@Component
class GlSnapshotStep implements BatchStep {

    private final JdbcClient jdbc;

    GlSnapshotStep(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public StepName name() {
        return StepName.GL_SNAPSHOT;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        int positions = jdbc.sql("""
                        insert into gl_snapshot (business_date, batch_kind, branch_code, gl_code, currency, closing_balance)
                        select ?, ?, branch_code, gl_code, currency, sum(case dr_cr when 'D' then amount else -amount end)
                        from journal_line
                        group by branch_code, gl_code, currency
                        having sum(case dr_cr when 'D' then amount else -amount end) <> 0
                        """)
                .params(context.businessDate(), context.kind().name())
                .update();
        return new Tally(positions, 0);
    }
}
