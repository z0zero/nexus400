package io.nexus400.query.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class StatementPeriodTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 3, 2);

    @ParameterizedTest
    @CsvSource({
        ", , 2026-03-01, 2026-03-02",
        ", 2026-02-27, 2026-02-01, 2026-02-27",
        "2026-01-30, , 2026-01-30, 2026-03-02",
        "2026-03-02, 2026-03-02, 2026-03-02, 2026-03-02",
        // 366 days, once in a common year with one day more and once in a leap year
        "2025-03-02, 2026-03-02, 2025-03-02, 2026-03-02",
        "2028-01-01, 2028-12-31, 2028-01-01, 2028-12-31"
    })
    void missingEndsComeFromTheBusinessDateAndTheMonth(LocalDate from, LocalDate to, LocalDate first, LocalDate last) {
        assertThat(StatementPeriod.of(from, to, TODAY)).isEqualTo(new StatementPeriod(first, last));
    }

    @ParameterizedTest
    @CsvSource({"2025-03-01, 2026-03-02", "2026-03-03, 2026-03-02", "-999999999-01-01, 2026-03-02"})
    void longAndReversedPeriodsAreRefused(LocalDate from, LocalDate to) {
        assertRefused(from, to);
    }

    @Test
    void theDefaultEndCountsForTheLengthToo() {
        assertRefused(LocalDate.of(2026, 3, 3), null);
        assertRefused(LocalDate.of(2025, 3, 1), null);
    }

    private static void assertRefused(LocalDate from, LocalDate to) {
        NxException refusal = catchThrowableOfType(NxException.class, () -> StatementPeriod.of(from, to, TODAY));
        assertThat(refusal.code()).isEqualTo(ErrorCode.VALIDATION_FAILED);
        assertThat(refusal.field()).isEqualTo("from");
    }
}
