package io.nexus400.query.gl;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount;
import io.nexus400.query.Filter;
import io.nexus400.query.KnownCodes;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import java.util.Comparator;
import java.util.List;
import org.springframework.stereotype.Repository;

/** The chart of accounts and the balances that period batches kept. */
@Repository
public class GlQueries {

    private static final PagedQuery<GlSnapshot> SNAPSHOTS = new PagedQuery<>(GlSnapshot.class, GlSnapshot.COLUMNS, "v_gl_snapshot",
            "business_date desc, batch_kind, branch_code, gl_code, currency");

    private final ReadDatabase database;
    private final KnownCodes codes;
    private final List<GlAccountSummary> chart;

    GlQueries(ReadDatabase database, KnownCodes codes, Catalog catalog) {
        this.database = database;
        this.codes = codes;
        this.chart = catalog.glAccounts().stream().sorted(Comparator.comparing(GlAccount::code)).map(GlAccountSummary::of).toList();
    }

    public PageResult<GlAccountSummary> accounts(PageRequest page) {
        List<GlAccountSummary> items = chart.stream().skip((long) page.number() * page.size()).limit(page.size()).toList();
        return new PageResult<>(items, page.number(), page.size(), chart.size());
    }

    public PageResult<GlSnapshot> snapshots(GlSnapshotFilter criteria, PageRequest page) {
        codes.requireBranch(criteria.branch());
        codes.requireGl(criteria.gl());
        codes.requireCurrency(criteria.currency());
        Filter filter = new Filter()
                .equal("business_date", criteria.businessDate())
                .equal("batch_kind", criteria.kind() == null ? null : criteria.kind().name())
                .equal("branch_code", criteria.branch())
                .equal("gl_code", criteria.gl())
                .equal("currency", criteria.currency());
        return database.read(jdbc -> SNAPSHOTS.page(jdbc, filter, page));
    }
}
