package io.nexus400.nativeibmi;

import com.ibm.as400.access.AS400JDBCDataSource;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;
import javax.sql.DataSource;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.jdbc.datasource.AbstractDataSource;

/**
 * The bounded pool of connections to the IBM i. It is not a data source bean, because everything Spring attaches to one (health,
 * transactions, templates) would work around the rules of this package.
 */
class NativeConnections implements DisposableBean {

    private final DataSource connections;

    NativeConnections(DataSource connections) {
        this.connections = connections;
    }

    /** Opens no connection yet. Without a complete configuration every attempt to get one names what is missing. */
    static NativeConnections of(NativeProperties properties) {
        List<String> missing = properties.missing();
        return new NativeConnections(missing.isEmpty() ? pool(new SignOnGuard(driver(properties)), properties) : notConfigured(missing));
    }

    static AS400JDBCDataSource driver(NativeProperties properties) {
        SignOn signOn = properties.signOn();
        AS400JDBCDataSource driver = new AS400JDBCDataSource();
        driver.setServerName(properties.host());
        driver.setUser(signOn.user());
        driver.setPassword(signOn.password().toCharArray());
        driver.setSecure(properties.secure());
        driver.setPrompt(false);
        // Commands go through a procedure and everything else is a query, so the driver may refuse any other statement.
        driver.setAccess("read call");
        driver.setAutoCommit(false);
        driver.setTransactionIsolation("read committed");
        // A reader then gets the last committed version of a row that a posting has locked, instead of waiting for it.
        driver.setConcurrentAccessResolution(AS400JDBCDataSource.CONCURRENTACCESS_USE_CURRENTLY_COMMITTED);
        // The first library is the default schema of the views. The library list of the server job is kept behind it.
        driver.setNaming("sql");
        driver.setLibraries(properties.schema() + ",*LIBL");
        // Values of the server job would decide otherwise: a date format with two digits for the year, a comma as decimal separator.
        driver.setDateFormat("iso");
        driver.setTimeFormat("iso");
        driver.setDecimalSeparator(".");
        // A read timeout on the socket works only when the calling thread itself reads from it.
        driver.setThreadUsed(false);
        driver.setSocketTimeout(Math.toIntExact(properties.queryTimeout().toMillis()));
        driver.setKeepAlive(true);
        return driver;
    }

    static HikariDataSource pool(DataSource driver, NativeProperties properties) {
        HikariConfig config = new HikariConfig();
        config.setPoolName("nexus-native");
        config.setDataSource(driver);
        config.setAutoCommit(false);
        config.setReadOnly(true);
        config.setMaximumPoolSize(properties.maximumPoolSize());
        // Every connection is a job on the IBM i, so idle ones are given back.
        config.setMinimumIdle(1);
        // Also becomes the login timeout of the driver.
        config.setConnectionTimeout(properties.connectTimeout().toMillis());
        config.setValidationTimeout(Math.min(config.getValidationTimeout(), properties.connectTimeout().toMillis()));
        // The server starts without the IBM i and says so.
        config.setInitializationFailTimeout(-1);
        return new HikariDataSource(config);
    }

    private static DataSource notConfigured(List<String> missing) {
        return new AbstractDataSource() {
            @Override
            public Connection getConnection() throws SQLException {
                throw new NotConfiguredException(missing);
            }

            @Override
            public Connection getConnection(String user, String password) throws SQLException {
                return getConnection();
            }
        };
    }

    DataSource dataSource() {
        return connections;
    }

    Connection open() throws SQLException {
        return connections.getConnection();
    }

    /** Ends the server jobs that are not at work, because an idle job can keep tables open. */
    void closeIdle() {
        if (connections instanceof HikariDataSource pool && pool.getHikariPoolMXBean() != null) {
            pool.getHikariPoolMXBean().softEvictConnections();
        }
    }

    @Override
    public void destroy() {
        if (connections instanceof HikariDataSource pool) {
            pool.close();
        }
    }
}
