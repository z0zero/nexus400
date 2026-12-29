package io.nexus400.nativeibmi;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.ReadDatabase;
import java.sql.SQLException;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedRuntimeException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The read views on Db2 for i.
 *
 * <p>Db2 for i has no snapshot over several statements. Every statement sees only committed rows and does not wait for a posting
 * (isolation *CS, currently committed), but a journal that is committed between two statements of one query shows in the second
 * only. The levels that would prevent this, *RS and *RR, hold locks that make postings wait for readers. So a page and its total
 * can differ by the postings of that moment; a journal and its lines cannot, because they are committed together and never change.
 */
@Component
class NativeReadDatabase implements ReadDatabase {

    private static final Logger LOG = LoggerFactory.getLogger(NativeReadDatabase.class);

    private final JdbcClient jdbc;
    private final TransactionTemplate transaction;

    NativeReadDatabase(NativeConnections connections) {
        this.jdbc = JdbcClient.create(connections.dataSource());
        // Isolation and read-only access are properties of the connection.
        this.transaction = new TransactionTemplate(new JdbcTransactionManager(connections.dataSource()));
    }

    @Override
    public <T> T read(Function<JdbcClient, T> queries) {
        try {
            return transaction.execute(status -> queries.apply(jdbc));
        } catch (NestedRuntimeException failure) {
            if (!failure.contains(SQLException.class)) {
                throw failure;
            }
            NativeFailure reason = NativeFailure.of(failure);
            LOG.error("A query on the IBM i failed: {} [{}]", reason.reason(), reason.identifiers());
            throw new NxException(ErrorCode.NATIVE_UNAVAILABLE, null, reason.reason());
        }
    }
}
