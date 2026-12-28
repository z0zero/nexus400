package io.nexus400.query.audit;

import io.nexus400.query.Filter;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import org.springframework.stereotype.Repository;

@Repository
public class AuditQueries {

    private static final PagedQuery<AuditRecord> RECORDS =
            new PagedQuery<>(AuditRecord.class, AuditRecord.COLUMNS, "v_audit", "audit_no desc");
    private static final PagedQuery<AuditSeal> SEALS =
            new PagedQuery<>(AuditSeal.class, AuditSeal.COLUMNS, "v_audit_seal", "business_date desc");

    private final ReadDatabase database;

    AuditQueries(ReadDatabase database) {
        this.database = database;
    }

    public PageResult<AuditRecord> records(AuditFilter criteria, PageRequest page) {
        Filter filter = new Filter()
                .matching("business_date >= :firstDate", "firstDate", criteria.from())
                .matching("business_date <= :lastDate", "lastDate", criteria.to())
                .equal("user_id", criteria.user())
                .equal("operation", criteria.operation() == null ? null : criteria.operation().name())
                .equal("outcome", criteria.outcome() == null ? null : criteria.outcome().name());
        return database.read(jdbc -> RECORDS.page(jdbc, filter, page));
    }

    public PageResult<AuditSeal> seals(PageRequest page) {
        return database.read(jdbc -> SEALS.page(jdbc, new Filter(), page));
    }
}
