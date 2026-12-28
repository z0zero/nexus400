package io.nexus400.query.recon;

import io.nexus400.query.Filter;
import io.nexus400.query.NewestFirst;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import io.nexus400.query.recon.ReconRun.Check;
import io.nexus400.query.recon.ReconRun.Outcome;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class ReconQueries {

    private static final PagedQuery<Outcome> RUNS =
            new PagedQuery<>(Outcome.class, Outcome.COLUMNS, "v_recon_run", NewestFirst.by("recon_id"));
    private static final PagedQuery<ExceptionItem> EXCEPTIONS =
            new PagedQuery<>(ExceptionItem.class, ExceptionItem.COLUMNS, "v_exception", NewestFirst.by("exception_id"));

    private final ReadDatabase database;

    ReconQueries(ReadDatabase database) {
        this.database = database;
    }

    public PageResult<ReconRun> runs(PageRequest page) {
        return database.read(jdbc -> {
            PageResult<Outcome> runs = RUNS.page(jdbc, new Filter(), page);
            Map<String, List<Check>> checks = checks(jdbc, runs.items().stream().map(Outcome::reconId).toList());
            return runs.map(run -> new ReconRun(run, checks.get(run.reconId())));
        });
    }

    /** @param status null for every status */
    public PageResult<ExceptionItem> exceptions(ExceptionStatus status, PageRequest page) {
        Filter filter = new Filter().equal("exception_status", status == null ? null : status.name());
        return database.read(jdbc -> EXCEPTIONS.page(jdbc, filter, page));
    }

    private static Map<String, List<Check>> checks(JdbcClient jdbc, List<String> reconIds) {
        if (reconIds.isEmpty()) {
            return Map.of();
        }
        return jdbc.sql("select " + Check.COLUMNS + " from v_recon_check where recon_id in (:reconIds) order by check_no")
                .param("reconIds", reconIds)
                .query(Check.class)
                .stream()
                .collect(Collectors.groupingBy(Check::reconId));
    }
}
