package io.nexus400.rules;

import static io.nexus400.core.catalog.BatchKind.EOD;
import static io.nexus400.core.catalog.BatchKind.EOM;
import static io.nexus400.core.catalog.BatchKind.EOY;
import static io.nexus400.core.catalog.BatchKind.SOD;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.catalog.HolidayCalendar;
import io.nexus400.rules.BatchSequence.Due;
import java.time.LocalDate;
import java.util.Set;
import org.junit.jupiter.api.Test;

class BatchSequenceTest {

    private static final LocalDate MONTH_END = LocalDate.of(2026, 1, 30);

    private final HolidayCalendar calendar = CatalogLoader.load().calendar();

    private Due next(LocalDate date, boolean opening, BatchKind... completed) {
        return BatchSequence.next(date, opening, Set.of(completed), calendar);
    }

    @Test
    void aMonthEndNeedsItsOwnBatchBeforeTheNextDay() {
        assertThat(next(MONTH_END, false)).isEqualTo(new Due(EOD, MONTH_END));
        assertThat(next(MONTH_END, false, EOD)).isEqualTo(new Due(EOM, MONTH_END));
        assertThat(next(MONTH_END, false, EOD, EOM)).isEqualTo(new Due(SOD, LocalDate.of(2026, 2, 2)));
    }

    @Test
    void aStartOfDayThatStoppedContinuesOnTheRolledDate() {
        assertThat(next(LocalDate.of(2026, 2, 2), true)).isEqualTo(new Due(SOD, LocalDate.of(2026, 2, 2)));
    }

    @Test
    void theYearEndsWithThreeBatches() {
        LocalDate yearEnd = LocalDate.of(2026, 12, 31);
        assertThat(next(yearEnd, false, EOD)).isEqualTo(new Due(EOM, yearEnd));
        assertThat(next(yearEnd, false, EOD, EOM)).isEqualTo(new Due(EOY, yearEnd));
        assertThat(next(yearEnd, false, EOD, EOM, EOY).kind()).isEqualTo(SOD);
    }

    @Test
    void weekendsAreSkippedInBothDirections() {
        assertThat(CalendarRules.isBusinessDay(LocalDate.of(2026, 1, 31), calendar)).isFalse();
        assertThat(CalendarRules.next(MONTH_END, calendar)).isEqualTo("2026-02-02");
        assertThat(CalendarRules.previous(LocalDate.of(2026, 2, 2), calendar)).isEqualTo(MONTH_END);
        assertThat(CalendarRules.endsMonth(LocalDate.of(2026, 1, 29), calendar)).isFalse();
    }
}
