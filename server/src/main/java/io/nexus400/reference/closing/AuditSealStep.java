package io.nexus400.reference.closing;

import io.nexus400.core.command.SortedJson;
import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Types;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * Seals all audit records that no earlier seal covers. The digest runs over the previous digest and the records, so a later
 * change of any record would break every seal after it.
 */
@Component
class AuditSealStep implements BatchStep {

    private record Seal(String digest, long lastAuditNo) {
        static final Seal NONE = new Seal(null, 0);
    }

    private static final int FETCH_SIZE = 1000;

    private final JdbcClient jdbc;
    private final JsonMapper mapper;

    AuditSealStep(JdbcClient jdbc, JsonMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    @Override
    public StepName name() {
        return StepName.AUDIT_SEAL;
    }

    /** The lock on the audit log waits for every command that has written its record, so no lower number can appear after the seal. */
    @Override
    public Tally run(BatchContext context, Part part) {
        jdbc.sql("select block_audit_log()").query((row, number) -> number).single();
        Seal previous = jdbc.sql("""
                        select digest, coalesce(max(last_audit_no) over (), 0) as last_audit_no
                        from audit_seal order by business_date desc limit 1
                        """)
                .query(Seal.class).optional().orElse(Seal.NONE);
        SealedText text = new SealedText(previous.digest());
        jdbc.sql("select * from v_audit where audit_no > ? order by audit_no").param(previous.lastAuditNo())
                .withFetchSize(FETCH_SIZE)
                .query(row -> {
                    text.add(row.getLong("audit_no"), SortedJson.text(mapper.valueToTree(columns(row))));
                });
        jdbc.sql("""
                        insert into audit_seal (business_date, record_count, first_audit_no, last_audit_no, digest, previous_digest)
                        values (?, ?, ?, ?, ?, ?)
                        """)
                .params(context.businessDate(), text.count(), text.first(), text.last(), text.digest(), previous.digest())
                .update();
        return new Tally(text.count(), 0);
    }

    /** Dates and times get the Java types whose JSON form is the one of the REST interface. */
    private static Map<String, Object> columns(ResultSet row) throws SQLException {
        Map<String, Object> columns = new HashMap<>();
        ResultSetMetaData view = row.getMetaData();
        for (int column = 1; column <= view.getColumnCount(); column++) {
            columns.put(view.getColumnLabel(column), switch (view.getColumnType(column)) {
                case Types.TIMESTAMP -> row.getObject(column, LocalDateTime.class);
                case Types.DATE -> row.getObject(column, LocalDate.class);
                default -> row.getObject(column);
            });
        }
        return columns;
    }
}
