package io.nexus400.nativeibmi;

import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.Operation;
import java.nio.charset.StandardCharsets;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Duration;
import org.springframework.jdbc.support.JdbcUtils;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * The call of SQL procedure NX_COMMAND, the only way this server changes data on the IBM i. The program behind it commits and rolls
 * back in a transaction of its own, so nothing here ends one.
 */
@Component
class CommandProcedure {

    /** Longer keys are invalid anyway. Cut to the length of the parameter they still are, and the program refuses them in its order. */
    static final int REQUEST_KEY_LENGTH = 200;
    static final int PAYLOAD_BYTES = 131_072;

    /** Only selects the language of a message text that this server never shows. The REST interface has the texts itself. */
    private static final String LANGUAGE = "en";

    /**
     * @param document result envelope, or null when the program ended before it could answer
     * @param httpStatus null in the same case
     */
    record Answer(String document, Integer httpStatus, String serverJob) {
    }

    /** The call failed. {@link #submitted()} tells whether the program may have run, and then nobody here knows what it did. */
    static final class CallFailedException extends Exception {

        private static final long serialVersionUID = 1L;

        private final boolean submitted;
        private final String serverJob;

        private CallFailedException(boolean submitted, String serverJob, Exception cause) {
            super(cause);
            this.submitted = submitted;
            this.serverJob = serverJob;
        }

        boolean submitted() {
            return submitted;
        }

        String serverJob() {
            return serverJob;
        }
    }

    private final NativeConnections connections;
    private final Duration commandTimeout;
    private final Duration batchTimeout;
    private final String call;

    CommandProcedure(NativeConnections connections, NativeProperties properties) {
        this.connections = connections;
        this.commandTimeout = properties.commandTimeout();
        this.batchTimeout = properties.batchTimeout();
        this.call = "{call " + properties.schema() + ".NX_COMMAND(?, ?, ?, ?, ?, ?, ?, ?, ?)}";
    }

    /** Sends the command once. It is never repeated here, whatever happens. */
    Answer call(CommandRequest request) throws CallFailedException {
        boolean submitted = false;
        String serverJob = ServerJob.UNKNOWN;
        Connection connection = null;
        CallableStatement statement = null;
        try {
            connection = connections.open();
            serverJob = ServerJob.of(connection);
            connection.setNetworkTimeout(Runnable::run, Math.toIntExact(timeout(request.operation()).toMillis()));
            statement = connection.prepareCall(call);
            bind(statement, request);
            submitted = true;
            statement.execute();
            String document = statement.getString(8);
            int httpStatus = statement.getInt(9);
            return new Answer(document, statement.wasNull() ? null : httpStatus, serverJob);
        } catch (SQLException | RuntimeException failure) {
            throw new CallFailedException(submitted && !refusedByDatabase(failure), serverJob, failure);
        } finally {
            // A failure to close cannot change an answer that is already here, so it is not reported as one.
            JdbcUtils.closeStatement(statement);
            JdbcUtils.closeConnection(connection);
        }
    }

    private Duration timeout(Operation operation) {
        return operation == Operation.BATCH_RUN ? batchTimeout : commandTimeout;
    }

    /** Class 42 says that Db2 did not find the procedure or did not allow the call. The program itself never lets an error out. */
    private static boolean refusedByDatabase(Exception failure) {
        return failure instanceof SQLException sql && sql.getSQLState() != null && sql.getSQLState().startsWith("42");
    }

    /** Whatever is absent arrives as null, because the program decides in which order problems are reported. */
    private static void bind(CallableStatement statement, CommandRequest request) throws SQLException {
        statement.setString(1, request.operation().name());
        text(statement, 2, request.channel() == null ? null : request.channel().code());
        statement.setString(3, request.user().userId());
        text(statement, 4, atMost(REQUEST_KEY_LENGTH, request.requestKey()));
        text(statement, 5, request.correlationId());
        statement.setString(6, LANGUAGE);
        String payload = document(request.payload());
        if (payload == null) {
            statement.setNull(7, Types.CLOB);
        } else {
            statement.setString(7, payload);
        }
        statement.registerOutParameter(8, Types.CLOB);
        statement.registerOutParameter(9, Types.INTEGER);
    }

    private static void text(CallableStatement statement, int index, String value) throws SQLException {
        if (value == null) {
            statement.setNull(index, Types.VARCHAR);
        } else {
            statement.setString(index, value);
        }
    }

    private static String atMost(int length, String value) {
        return value == null || value.length() <= length ? value : value.substring(0, length);
    }

    /** A document that does not fit is as unusable as none. */
    private static String document(JsonNode payload) {
        if (payload == null) {
            return null;
        }
        String document = payload.toString();
        return document.getBytes(StandardCharsets.UTF_8).length > PAYLOAD_BYTES ? null : document;
    }
}
