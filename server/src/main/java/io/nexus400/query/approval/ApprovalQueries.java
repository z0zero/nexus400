package io.nexus400.query.approval;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.query.Filter;
import io.nexus400.query.NewestFirst;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class ApprovalQueries {

    private static final PagedQuery<Approval> NEWEST_FIRST =
            new PagedQuery<>(Approval.class, Approval.COLUMNS, "v_approval", NewestFirst.by("approval_id"));

    private static final String REVERSAL = "REVERSAL";
    private static final String MANUAL_JOURNAL = "GLJ";
    private static final String FINANCE = "FINANCE";

    private final ReadDatabase database;
    private final Catalog catalog;
    private final JsonMapper mapper;

    ApprovalQueries(ReadDatabase database, Catalog catalog, JsonMapper mapper) {
        this.database = database;
        this.catalog = catalog;
        this.mapper = mapper;
    }

    /**
     * @param status null for every status
     * @param maker null for the requests of everybody
     */
    public PageResult<Approval> search(ApprovalStatus status, String maker, PageRequest page) {
        Filter filter = new Filter()
                .equal("approval_status", status == null ? null : status.name())
                .equal("maker", maker);
        return database.read(jdbc -> NEWEST_FIRST.page(jdbc, filter, page));
    }

    public Optional<ApprovalDetail> find(String approvalId) {
        return database.read(jdbc -> jdbc.sql("select " + Approval.COLUMNS + " from v_approval where approval_id = ?")
                .param(approvalId)
                .query(Approval.class)
                .optional()
                .map(approval -> detail(jdbc, approval)));
    }

    private ApprovalDetail detail(JdbcClient jdbc, Approval approval) {
        JsonNode payload = mapper.readTree(jdbc.sql("select payload_json from v_approval where approval_id = ?")
                .param(approval.approvalId()).query(String.class).single());
        return new ApprovalDetail(approval, payload, approverRoles(jdbc, approval.operation(), payload));
    }

    /** The catalogue lists everybody who decides on reversals, but manual journals belong to finance and all others do not. */
    private List<String> approverRoles(JdbcClient jdbc, String operation, JsonNode payload) {
        Predicate<String> decides = role -> true;
        if (REVERSAL.equals(operation)) {
            boolean manual = MANUAL_JOURNAL.equals(jdbc.sql("select txn_code from v_journal where reference = ?")
                    .param(payload.required("reference").stringValue()).query(String.class).single());
            decides = role -> FINANCE.equals(role) == manual;
        }
        return catalog.approverRoles(operation).stream().filter(decides).sorted().toList();
    }
}
