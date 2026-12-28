package io.nexus400.query.system;

import io.nexus400.rules.BatchSequence;
import java.time.LocalDate;

/** @param requiredBatch the next batch the sequence accepts */
public record BusinessDayStatus(LocalDate businessDate, String state, LocalDate previousBusinessDate, LocalDate nextBusinessDate,
        boolean isMonthEnd, boolean isYearEnd, BatchSequence.Due requiredBatch) {
}
