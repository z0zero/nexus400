package io.nexus400.query.suspense;

import io.nexus400.query.Filter;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import org.springframework.stereotype.Repository;

@Repository
public class SuspenseQueries {

    /** Identifiers are text, so that SU10 would sort before SU9. They only decide between items of the same moment. */
    private static final PagedQuery<SuspenseItem> NEWEST_FIRST =
            new PagedQuery<>(SuspenseItem.class, SuspenseItem.COLUMNS, "v_suspense", "created_at desc, suspense_id desc");

    private final ReadDatabase database;

    SuspenseQueries(ReadDatabase database) {
        this.database = database;
    }

    /** @param status null for items of every status */
    public PageResult<SuspenseItem> items(SuspenseStatus status, PageRequest page) {
        Filter filter = new Filter().equal("suspense_status", status == null ? null : status.name());
        return database.read(jdbc -> NEWEST_FIRST.page(jdbc, filter, page));
    }
}
