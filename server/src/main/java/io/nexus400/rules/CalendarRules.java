package io.nexus400.rules;

import io.nexus400.core.catalog.HolidayCalendar;
import java.time.LocalDate;
import java.util.function.UnaryOperator;

/** Business days: neither weekend nor published holiday. */
public final class CalendarRules {

    private CalendarRules() {
    }

    public static boolean isBusinessDay(LocalDate date, HolidayCalendar calendar) {
        return !calendar.weekend().contains(date.getDayOfWeek())
                && calendar.holidays().stream().noneMatch(holiday -> holiday.date().equals(date));
    }

    /** The first business day after the date. */
    public static LocalDate next(LocalDate date, HolidayCalendar calendar) {
        return seek(date.plusDays(1), calendar, day -> day.plusDays(1));
    }

    /** The last business day before the date. */
    public static LocalDate previous(LocalDate date, HolidayCalendar calendar) {
        return seek(date.minusDays(1), calendar, day -> day.minusDays(1));
    }

    private static LocalDate seek(LocalDate start, HolidayCalendar calendar, UnaryOperator<LocalDate> step) {
        LocalDate date = start;
        while (!isBusinessDay(date, calendar)) {
            date = step.apply(date);
        }
        return date;
    }

    /** True for the last business day of its month. */
    public static boolean endsMonth(LocalDate businessDate, HolidayCalendar calendar) {
        return next(businessDate, calendar).getMonth() != businessDate.getMonth();
    }

    /** True for the last business day of its year. */
    public static boolean endsYear(LocalDate businessDate, HolidayCalendar calendar) {
        return next(businessDate, calendar).getYear() != businessDate.getYear();
    }
}
