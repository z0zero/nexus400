package io.nexus400.reference.recon;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Items a person has to look at. */
@Repository
public class ExceptionStore {

    /**
     * A new exception. Branch, amount, currency and source may be null.
     *
     * @param uniqueMarker when set, only the first item with this marker is stored
     */
    public record NewException(String type, LocalDate businessDate, String branch, BigDecimal amount, String currency,
            String sourceRef, String detail, String uniqueMarker) {
    }

    private final JdbcClient jdbc;

    ExceptionStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Returns the identifier, or empty when an item with the same marker exists already. */
    public Optional<String> open(NewException item) {
        return jdbc.sql("""
                        insert into exception_item (type, business_date, branch_code, amount, currency, source_ref, detail, unique_marker)
                        values (?, ?, ?, ?, ?, ?, ?, ?)
                        on conflict (unique_marker) do nothing
                        returning exception_id
                        """)
                .params(item.type(), item.businessDate(), item.branch(), item.amount(), item.currency(), item.sourceRef(),
                        item.detail(), item.uniqueMarker())
                .query(String.class)
                .optional();
    }
}
