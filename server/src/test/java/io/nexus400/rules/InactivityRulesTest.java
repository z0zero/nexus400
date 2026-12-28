package io.nexus400.rules;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.constraints.IntRange;
import org.junit.jupiter.api.Test;

class InactivityRulesTest {

    /** 2025-02-04 is day 1, so 2026-01-30 is day 361. One day later in February it is day 360. */
    @Test
    void theTransactionDateIsDayOne() {
        assertThat(InactivityRules.unusedSince(LocalDate.of(2026, 1, 30), 360)).isEqualTo("2025-02-04");
    }

    @Property
    void theLimitItselfIsStillInTime(@ForAll @IntRange(min = 1, max = 3000) int afterDays,
            @ForAll @IntRange(min = 0, max = 4000) int unusedDays) {
        LocalDate businessDate = LocalDate.of(2026, 1, 30);
        LocalDate lastUse = businessDate.minusDays(unusedDays);
        long dayNumber = ChronoUnit.DAYS.between(lastUse, businessDate) + 1;
        assertThat(!lastUse.isAfter(InactivityRules.unusedSince(businessDate, afterDays))).isEqualTo(dayNumber > afterDays);
    }
}
