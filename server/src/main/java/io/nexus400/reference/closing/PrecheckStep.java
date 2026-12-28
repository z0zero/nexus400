package io.nexus400.reference.closing;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.day.BusinessDay;
import io.nexus400.reference.day.BusinessDayStore;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Opens the end of day by closing the bank for postings. The other batches only make sure that it is closed. */
@Component
class PrecheckStep implements BatchStep {

    private final BusinessDayStore days;
    private final JdbcClient jdbc;

    PrecheckStep(BusinessDayStore days, JdbcClient jdbc) {
        this.days = days;
        this.jdbc = jdbc;
    }

    @Override
    public StepName name() {
        return StepName.PRECHECK;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        BusinessDay day = days.lockForChange();
        if (context.kind() == BatchKind.EOD) {
            requireTillsClosed();
            days.changeState(BusinessDay.State.CLOSING);
        } else if (day.state() != BusinessDay.State.CLOSED) {
            throw new NxException(ErrorCode.BATCH_SEQUENCE, null, day.businessDate() + " is " + day.state() + ".");
        }
        return new Tally(1, 0);
    }

    /** Tills are opened under the shared day lock, so none can appear after this count. */
    private void requireTillsClosed() {
        long open = jdbc.sql("select count(*) from till where status = 'OPEN'").query(Long.class).single();
        if (open > 0) {
            throw new NxException(ErrorCode.TILLS_STILL_OPEN, null, "Open tills: " + open + ".");
        }
    }
}
