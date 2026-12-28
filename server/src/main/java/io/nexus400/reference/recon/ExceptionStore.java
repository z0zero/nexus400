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

    public boolean isOpen(String type, String sourceRef) {
        return jdbc.sql("select exists (select 1 from exception_item where type = ? and source_ref = ? and status = 'OPEN')")
                .params(type, sourceRef)
                .query(Boolean.class)
                .single();
    }

    /** Resolves the open items of a source whose cause the bank has removed by another command. Returns false when none was open. */
    public boolean resolve(String type, String sourceRef, String userId, String note) {
        return jdbc.sql("""
                        update exception_item
                        set status = 'RESOLVED', resolved_by = ?, resolved_at = clock_timestamp(), resolution_note = ?
                        where type = ? and source_ref = ? and status = 'OPEN'
                        """)
                .params(userId, note, type, sourceRef)
                .update() > 0;
    }
}
