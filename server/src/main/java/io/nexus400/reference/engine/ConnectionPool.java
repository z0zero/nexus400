package io.nexus400.reference.engine;

import com.zaxxer.hikari.HikariDataSource;
import java.sql.SQLException;
import java.sql.SQLTransientConnectionException;
import javax.sql.DataSource;
import org.springframework.stereotype.Component;
import org.springframework.transaction.CannotCreateTransactionException;

/** Tells a pool whose connections are all busy from a database that is away. The pool reports the same timeout for both. */
@Component
class ConnectionPool {

    private final HikariDataSource pool;

    ConnectionPool(DataSource dataSource) throws SQLException {
        this.pool = dataSource.unwrap(HikariDataSource.class);
    }

    /** True when the work never began because others kept every connection. */
    boolean wasCrowded(RuntimeException failure) {
        return failure instanceof CannotCreateTransactionException notBegun
                && notBegun.contains(SQLTransientConnectionException.class)
                && pool.getHikariPoolMXBean().getActiveConnections() >= pool.getMaximumPoolSize();
    }
}
