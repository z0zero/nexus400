package io.nexus400.reference.audit;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Fingerprint;
import java.time.Duration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * Appends one record per command outcome, in whatever transaction the caller holds.
 *
 * <p>The insert keeps a ROW EXCLUSIVE lock on the table until commit. Sealing a day takes the table in SHARE ROW EXCLUSIVE mode and
 * so waits for every record that is still in flight.
 */
@Repository
public class AuditTrail {

    private static final String NO_CHANNEL = "NONE";
    private static final int MAX_KEY = 64;

    private final JdbcClient jdbc;
    private final Catalog catalog;

    AuditTrail(JdbcClient jdbc, Catalog catalog) {
        this.jdbc = jdbc;
        this.catalog = catalog;
    }

    public void record(CommandRequest request, CommandResult result, Duration elapsed) {
        jdbc.sql("""
                        insert into audit_log (business_date, user_id, role_code, branch_code, channel, operation, request_key, outcome,
                                               replayed, error_code, reference, approval_id, correlation_id, payload_digest, execution_ms)
                        values (:businessDate, :user, :role, :branch, :channel, :operation, :requestKey, :outcome,
                                :replayed, :errorCode, :reference, :approvalId, :correlationId, :payloadDigest, :executionMs)
                        """)
                .param("businessDate", result.businessDate())
                .param("user", request.user().userId())
                .param("role", request.user().role().code())
                .param("branch", request.user().branch())
                .param("channel", request.channel() == null ? NO_CHANNEL : request.channel().code())
                .param("operation", request.operation().name())
                .param("requestKey", shortened(request.requestKey()))
                .param("outcome", result.status().name())
                .param("replayed", result.replayed())
                .param("errorCode", result.error() == null ? null : catalog.error(result.error().code()).code())
                .param("reference", result.reference())
                .param("approvalId", result.approvalId())
                .param("correlationId", request.correlationId())
                .param("payloadDigest", request.payload() == null ? null : Fingerprint.ofPayload(request.payload()))
                .param("executionMs", (int) elapsed.toMillis())
                .update();
    }

    /** A refused key may have any length. */
    private static String shortened(String requestKey) {
        return requestKey == null || requestKey.length() <= MAX_KEY ? requestKey : requestKey.substring(0, MAX_KEY);
    }
}
