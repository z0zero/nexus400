package io.nexus400.query;

import io.nexus400.core.error.NxException;
import java.time.LocalDate;

/** Both dates belong to the range. Null leaves that side open. */
public record DateRange(LocalDate from, LocalDate to) {

    public DateRange {
        if (from != null && to != null && from.isAfter(to)) {
            throw NxException.invalid("from", "Must not be after to.");
        }
    }
}
