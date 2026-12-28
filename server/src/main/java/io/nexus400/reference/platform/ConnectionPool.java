package io.nexus400.reference.platform;

import com.zaxxer.hikari.HikariDataSource;
import java.sql.SQLException;
import java.sql.SQLTransientConnectionException;
import javax.sql.DataSource;
import org.springframework.stereotype.Component;
import org.springframework.transaction.CannotCreateTransactionException;

/** Tells a pool whose connections are all busy from a database that is away. The pool reports the same timeout for both. */
@Component
public class ConnectionPool {

    private final HikariDataSource pool;

    ConnectionPool(DataSource dataSource) throws SQLException {
        this.pool = dataSource.unwrap(HikariDataSource.class);
    }

    /** True when the work never began because others kept every connection. */
    public boolean wasCrowded(RuntimeException failure) {
        return neverBegan(failure) && pool.getHikariPoolMXBean().getActiveConnections() >= pool.getMaximumPoolSize();
    }

    /** True when the work never began because the database gave no connection. */
    public boolean wasWithoutDatabase(RuntimeException failure) {
        return neverBegan(failure) && !wasCrowded(failure);
    }

    private static boolean neverBegan(RuntimeException failure) {
        return failure instanceof CannotCreateTransactionException notBegun && notBegun.contains(SQLTransientConnectionException.class);
    }

    /**
     * Gives up the idle connections. The pool hands out a connection that was in use half a second ago without a look at it. When the
     * database has restarted meanwhile, every one of them is dead.
     */
    void renew() {
        pool.getHikariPoolMXBean().softEvictConnections();
    }
}
