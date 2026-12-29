package io.nexus400.query.system;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.HolidayCalendar;
import io.nexus400.query.ReadDatabase;
import io.nexus400.rules.BatchSequence;
import io.nexus400.rules.CalendarRules;
import java.time.LocalDate;
import java.util.Set;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class BusinessDayQueries {

    private record Day(LocalDate businessDate, String dayState, LocalDate previousDate) {
    }

    private final ReadDatabase database;
    private final HolidayCalendar calendar;

    BusinessDayQueries(ReadDatabase database, Catalog catalog) {
        this.database = database;
        this.calendar = catalog.calendar();
    }

    public BusinessDayStatus current() {
        return database.read(jdbc -> {
            Day day = jdbc.sql("select business_date, day_state, previous_date from v_business_day").query(Day.class).single();
            LocalDate date = day.businessDate();
            return new BusinessDayStatus(date, day.dayState(), day.previousDate(), CalendarRules.next(date, calendar),
                    CalendarRules.endsMonth(date, calendar), CalendarRules.endsYear(date, calendar),
                    BatchSequence.next(date, "OPENING".equals(day.dayState()), completedBatches(jdbc, date), calendar));
        });
    }

    private static Set<BatchKind> completedBatches(JdbcClient jdbc, LocalDate businessDate) {
        return Set.copyOf(jdbc.sql("select batch_kind from v_batch_run where business_date = ? and run_status = 'COMPLETED'")
                .param(businessDate)
                .query((row, number) -> BatchKind.valueOf(row.getString("batch_kind")))
                .list());
    }
}
