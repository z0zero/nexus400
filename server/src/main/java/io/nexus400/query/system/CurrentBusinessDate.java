package io.nexus400.query.system;

import java.time.LocalDate;
import org.springframework.jdbc.core.simple.JdbcClient;

/** The date a query uses when the caller names none. */
public final class CurrentBusinessDate {

    private CurrentBusinessDate() {
    }

    /** @param jdbc of the running query, so that the date and the data belong to the same moment */
    public static LocalDate read(JdbcClient jdbc) {
        return jdbc.sql("select business_date from v_business_day").query(LocalDate.class).single();
    }
}
