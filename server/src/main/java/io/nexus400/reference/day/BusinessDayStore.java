package io.nexus400.reference.day;

import java.time.LocalDate;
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

    /**
     * Waits for every posting that saw the current state and lets no new one start until the transaction ends.
     *
     * <p>It locks the table, which {@link #hold} shares as well. New share locks on a row overtake whoever waits for the row, so a bank
     * that never stops posting would keep the end of day waiting for ever. Requests for the table queue in the order they arrive.
     */
    public BusinessDay lockForChange() {
        jdbc.sql("lock table business_day in exclusive mode").update();
        return current();
    }

    public void changeState(BusinessDay.State state) {
        jdbc.sql("update business_day set state = ?").param(state.name()).update();
    }

    /** Moves the bank to the next business date. Postings stay closed until the state becomes OPEN. */
    public void rollTo(LocalDate nextDate) {
        jdbc.sql("update business_day set previous_date = business_date, business_date = ?, state = 'OPENING'").param(nextDate).update();
    }
}
