package io.nexus400.rules;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.core.catalog.HolidayCalendar;
import java.time.LocalDate;
import java.util.Set;

/** The order of day-end, period-end and start-of-day batches. */
public final class BatchSequence {

    /** A batch and the business date it belongs to. */
    public record Due(BatchKind kind, LocalDate businessDate) {
    }

    private BatchSequence() {
    }

    /**
     * The only batch the sequence accepts next.
     *
     * @param opening true between the roll to the business date and its opening, when only the start of day can continue
     * @param completed kinds completed for the business date
     */
    public static Due next(LocalDate businessDate, boolean opening, Set<BatchKind> completed, HolidayCalendar calendar) {
        if (opening) {
            return new Due(BatchKind.SOD, businessDate);
        }
        if (!completed.contains(BatchKind.EOD)) {
            return new Due(BatchKind.EOD, businessDate);
        }
        if (CalendarRules.endsMonth(businessDate, calendar) && !completed.contains(BatchKind.EOM)) {
            return new Due(BatchKind.EOM, businessDate);
        }
        if (CalendarRules.endsYear(businessDate, calendar) && !completed.contains(BatchKind.EOY)) {
            return new Due(BatchKind.EOY, businessDate);
        }
        return new Due(BatchKind.SOD, CalendarRules.next(businessDate, calendar));
    }
}
