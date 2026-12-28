package io.nexus400.nativeibmi;

import io.nexus400.core.contract.ContractFiles;
import io.nexus400.core.platform.NativeStatus.State;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.Date;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * One round trip through RPG and Db2 for i. The first one that reaches a build also compares the views with the read contract,
 * because a server and an installation of different versions would otherwise fail at some query later.
 */
@Component
class HealthProbe {

    private record ReadContract(Map<String, List<Column>> views) {
    }

    private record Column(String name) {
    }

    private static final Logger LOG = LoggerFactory.getLogger(HealthProbe.class);

    /** JTOpen reports the product version as {@code 07.05.0000 V7R5m0}. */
    private static final Pattern RELEASE = Pattern.compile("V\\d+R\\d+[mM]\\d+");

    private final NativeConnections connections;
    private final String call;
    private final int timeoutMillis;
    private final Map<String, List<Column>> views = ContractFiles.read("read-views.json", ReadContract.class).views();
    private String comparedBuild;

    HealthProbe(NativeConnections connections, NativeProperties properties) {
        this.connections = connections;
        this.call = "{call " + properties.schema() + ".NX_PING(?, ?, ?, ?)}";
        this.timeoutMillis = Math.toIntExact(properties.connectTimeout().toMillis());
    }

    /** Never throws. Not for concurrent use. */
    ServiceState run() {
        OffsetDateTime now = OffsetDateTime.now();
        try (Connection connection = connections.open()) {
            connection.setNetworkTimeout(Runnable::run, timeoutMillis);
            ServiceState answer = ping(connection, now);
            LOG.debug("NX_PING was answered by job {}", ServerJob.of(connection));
            if (answer.usable() && !answer.buildId().equals(comparedBuild)) {
                String mismatch = firstMismatch(connection);
                if (mismatch != null) {
                    return withProblem(answer, "View " + mismatch + " is missing or belongs to another version of Nexus400.");
                }
                comparedBuild = answer.buildId();
            }
            return answer;
        } catch (SQLException | RuntimeException unanswered) {
            NativeFailure failure = NativeFailure.of(unanswered);
            LOG.debug("NX_PING failed: {} [{}]", failure.reason(), failure.identifiers());
            return ServiceState.unusable(state(unanswered, failure), failure.reason(), now);
        }
    }

    private static State state(Exception unanswered, NativeFailure failure) {
        if (unanswered instanceof NotConfiguredException) {
            return State.NOT_CONFIGURED;
        }
        return failure.reached() ? State.INCOMPLETE : State.UNREACHABLE;
    }

    private ServiceState ping(Connection connection, OffsetDateTime now) throws SQLException {
        try (CallableStatement statement = connection.prepareCall(call)) {
            statement.registerOutParameter(1, Types.VARCHAR);
            statement.registerOutParameter(2, Types.VARCHAR);
            statement.registerOutParameter(3, Types.DATE);
            statement.registerOutParameter(4, Types.VARCHAR);
            statement.execute();
            String buildId = statement.getString(1);
            Date businessDate = statement.getDate(3);
            ServiceState answer = new ServiceState(State.AVAILABLE, null, buildId, statement.getString(2), release(connection),
                    businessDate == null ? null : businessDate.toLocalDate(), statement.getString(4), now);
            if (buildId == null) {
                return withProblem(answer, "The installation on the IBM i has no build identifier.");
            }
            return businessDate == null ? withProblem(answer, "The business day on the IBM i cannot be read.") : answer;
        }
    }

    private static ServiceState withProblem(ServiceState answer, String problem) {
        return new ServiceState(State.INCOMPLETE, problem, answer.buildId(), answer.systemLevel(), answer.osRelease(),
                answer.businessDate(), answer.dayState(), answer.checkedAt());
    }

    private static String release(Connection connection) throws SQLException {
        Matcher release = RELEASE.matcher(connection.getMetaData().getDatabaseProductVersion());
        return release.find() ? release.group().toUpperCase(Locale.ROOT) : null;
    }

    /** Preparing a query that names every column is enough for Db2 to check them; no row is read. */
    private String firstMismatch(Connection connection) throws SQLException {
        for (Map.Entry<String, List<Column>> view : views.entrySet()) {
            String columns = view.getValue().stream().map(Column::name).collect(Collectors.joining(", "));
            try (Statement statement = connection.createStatement()) {
                statement.executeQuery("select " + columns + " from " + view.getKey() + " where 1 = 0").close();
            } catch (SQLException refused) {
                NativeFailure failure = NativeFailure.of(refused);
                if (!failure.reached()) {
                    throw refused;
                }
                LOG.error("View {} cannot be read: {} [{}]", view.getKey(), failure.reason(), failure.identifiers());
                return view.getKey();
            }
        }
        return null;
    }
}
