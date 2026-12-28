package io.nexus400.core.catalog;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;

/** Published non-business days. */
public record HolidayCalendar(Set<DayOfWeek> weekend, List<Holiday> holidays) {

    public record Holiday(LocalDate date, String name) {
    }
}
