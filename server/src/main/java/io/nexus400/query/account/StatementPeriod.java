package io.nexus400.query.account;

import io.nexus400.core.error.NxException;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;

/** Whole business dates, both ends included. */
record StatementPeriod(LocalDate from, LocalDate to) {

    private static final int MAX_DAYS = 366;

    /**
     * @param from null for the first day of the month in which the period ends
     * @param to null for the current business date
     */
    static StatementPeriod of(LocalDate from, LocalDate to, LocalDate businessDate) {
        LocalDate last = to == null ? businessDate : to;
        LocalDate first = from == null ? last.withDayOfMonth(1) : from;
        if (first.isAfter(last)) {
            throw NxException.invalid("from", "The period would end on " + last + ", before it starts.");
        }
        if (ChronoUnit.DAYS.between(first, last) >= MAX_DAYS) {
            throw NxException.invalid("from", "A statement covers at most " + MAX_DAYS + " calendar days.");
        }
        return new StatementPeriod(first, last);
    }
}
