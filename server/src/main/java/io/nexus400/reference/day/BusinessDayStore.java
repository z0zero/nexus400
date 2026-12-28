package io.nexus400.reference.day;

import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The single bank-wide business day. */
@Repository
public class BusinessDayStore {

    private static final String SELECT = "select business_date, state, previous_date from business_day";

    private final JdbcClient jdbc;

    BusinessDayStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public BusinessDay current() {
        return find().orElseThrow(() -> new IllegalStateException("The database holds no business day. Seed it first."));
    }

    public Optional<BusinessDay> find() {
        return jdbc.sql(SELECT).query(BusinessDay.class).optional();
    }

    /**
     * Reads the day and keeps it from changing until the transaction ends. The share lock lets postings run side by side but
     * makes a batch wait for them before it can leave the state OPEN. It is taken before every lock except the request key.
     */
    public BusinessDay hold() {
        return jdbc.sql(SELECT + " for share").query(BusinessDay.class).single();
    }
}
