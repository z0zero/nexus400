package io.nexus400.core.catalog;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/** Published non-business days. */
public record HolidayCalendar(Set<DayOfWeek> weekend, List<Holiday> holidays) {

    public record Holiday(LocalDate date, String name) {
    }

    public Set<LocalDate> holidayDates() {
        return holidays.stream().map(Holiday::date).collect(Collectors.toUnmodifiableSet());
    }
}
