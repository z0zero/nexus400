package io.nexus400.query.risk;

import io.nexus400.query.Filter;
import io.nexus400.query.NewestFirst;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import org.springframework.stereotype.Repository;

@Repository
public class RiskQueries {

    private static final PagedQuery<RiskFlag> NEWEST_FIRST =
            new PagedQuery<>(RiskFlag.class, RiskFlag.COLUMNS, "v_risk_flag", NewestFirst.by("flag_id"));

    private final ReadDatabase database;

    RiskQueries(ReadDatabase database) {
        this.database = database;
    }

    /** @param status null for every status */
    public PageResult<RiskFlag> flags(RiskFlagStatus status, PageRequest page) {
        Filter filter = new Filter().equal("flag_status", status == null ? null : status.name());
        return database.read(jdbc -> NEWEST_FIRST.page(jdbc, filter, page));
    }
}
