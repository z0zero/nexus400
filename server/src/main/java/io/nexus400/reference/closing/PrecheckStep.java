package io.nexus400.reference.closing;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.day.BusinessDay;
import io.nexus400.reference.day.BusinessDayStore;
import io.nexus400.reference.rail.RailDelivery;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Opens the end of day by closing the bank for postings. Orders the rails have not answered by then are in doubt. The other batches
 * only make sure that the bank is closed.
 */
@Component
class PrecheckStep implements BatchStep {

    private final BusinessDayStore days;
    private final RailDelivery rails;
    private final JdbcClient jdbc;

    PrecheckStep(BusinessDayStore days, RailDelivery rails, JdbcClient jdbc) {
        this.days = days;
        this.rails = rails;
        this.jdbc = jdbc;
    }

    @Override
    public StepName name() {
        return StepName.PRECHECK;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        BusinessDay day = days.lockForChange();
        if (context.kind() != BatchKind.EOD) {
            requireClosed(day);
            return new Tally(1, 0);
        }
        requireTillsClosed();
        days.changeState(BusinessDay.State.CLOSING);
        return new Tally(1 + rails.sweepUnanswered(day), 0);
    }

    private static void requireClosed(BusinessDay day) {
        if (day.state() != BusinessDay.State.CLOSED) {
            throw new NxException(ErrorCode.BATCH_SEQUENCE, null, day.businessDate() + " is " + day.state() + ".");
        }
    }

    /** Tills are opened under the shared day lock, so none can appear after this count. */
    private void requireTillsClosed() {
        long open = jdbc.sql("select count(*) from till where status = 'OPEN'").query(Long.class).single();
        if (open > 0) {
            throw new NxException(ErrorCode.TILLS_STILL_OPEN, null, "Open tills: " + open + ".");
        }
    }
}
