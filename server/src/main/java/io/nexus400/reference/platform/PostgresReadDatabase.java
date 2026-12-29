package io.nexus400.reference.platform;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.ReadDatabase;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/** The read views on PostgreSQL. A query changes nothing, so one whose connection breaks is simply asked again. */
@Component
class PostgresReadDatabase implements ReadDatabase {

    private static final Logger LOG = LoggerFactory.getLogger(PostgresReadDatabase.class);

    private final JdbcClient jdbc;
    private final ConnectionPool pool;
    private final TransactionTemplate snapshot;

    PostgresReadDatabase(JdbcClient jdbc, ConnectionPool pool, PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.pool = pool;
        this.snapshot = new TransactionTemplate(transactionManager);
        this.snapshot.setReadOnly(true);
        this.snapshot.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
    }

    @Override
    public <T> T read(Function<JdbcClient, T> queries) {
        try {
            return ask(queries);
        } catch (RuntimeException failure) {
            if (pool.wasWithoutDatabase(failure) || !LostConnection.caused(failure)) {
                throw explained(failure);
            }
            LOG.info("A query lost its connection and is asked again: {}", reason(failure));
            pool.renew();
        }
        try {
            return ask(queries);
        } catch (RuntimeException failure) {
            throw explained(failure);
        }
    }

    private <T> T ask(Function<JdbcClient, T> queries) {
        return snapshot.execute(status -> {
            waitForReset();
            return queries.apply(jdbc);
        });
    }

    /**
     * A reset of the sandbox empties the tables with TRUNCATE. A snapshot from before that sees them empty and never the old bank, so
     * the query first waits for the reset to end. This statement takes no snapshot, the first one after it does.
     */
    private void waitForReset() {
        jdbc.sql("lock table idempotency_record in access share mode").update();
    }

    private RuntimeException explained(RuntimeException failure) {
        if (pool.wasCrowded(failure)) {
            LOG.warn("A query got no connection, because all of them are in use");
            return new NxException(ErrorCode.INTERNAL_ERROR, null, "No database connection became free in time.");
        }
        if (pool.wasWithoutDatabase(failure) || LostConnection.caused(failure)) {
            LOG.error("A query could not reach the database: {}", reason(failure));
            return new DatabaseAwayException(failure);
        }
        return failure;
    }

    private static String reason(RuntimeException failure) {
        return NestedExceptionUtils.getMostSpecificCause(failure).getMessage();
    }
}
