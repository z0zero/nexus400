package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.ibm.as400.access.AS400JDBCDataSource;
import com.ibm.as400.access.AS400SecurityException;
import com.zaxxer.hikari.HikariDataSource;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.UnknownHostException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.jdbc.datasource.AbstractDataSource;

/** Settings of driver and pool. Whether an IBM i accepts them is not shown here: NATIVE VERIFICATION PENDING. */
class NativeConnectionsTest {

    private static final Map<String, String> COMPLETE = Map.of("nexus.native.host", "ibmi.invalid", "nexus.native.user", "NXRUN",
            "nexus.native.password", "not-a-real-password");

    private static NativeProperties bind(Map<String, String> values) {
        return new Binder(new MapConfigurationPropertySource(values)).bindOrCreate("nexus.native", NativeProperties.class);
    }

    @Test
    void theDriverIsSecureSilentAndReadOnlyExceptForCalls() {
        AS400JDBCDataSource driver = NativeConnections.driver(bind(COMPLETE));

        assertThat(driver.isSecure()).isTrue();
        assertThat(driver.isPrompt()).isFalse();
        assertThat(driver.isThreadUsed()).as("a read timeout needs this").isFalse();
        assertThat(driver.isAutoCommit()).isFalse();
        assertThat(driver.getAccess()).isEqualTo("read call");
        assertThat(driver.getTransactionIsolation()).isEqualTo("read committed");
        assertThat(driver.getConcurrentAccessResolution()).isEqualTo(AS400JDBCDataSource.CONCURRENTACCESS_USE_CURRENTLY_COMMITTED);
        assertThat(driver.getNaming()).isEqualTo("sql");
        assertThat(driver.getLibraries()).isEqualTo("NXDATA,*LIBL");
        assertThat(driver.getDateFormat()).isEqualTo("iso");
        assertThat(driver.getDecimalSeparator()).isEqualTo(".");
        assertThat(driver.getSocketTimeout()).isEqualTo(30_000);
        assertThat(driver.getServerName()).isEqualTo("ibmi.invalid");
        assertThat(driver.getUser()).isEqualTo("NXRUN");
    }

    @Test
    void thePoolIsBoundedAndDoesNotNeedTheIbmiToStart() {
        try (HikariDataSource pool = NativeConnections.pool(new AS400JDBCDataSource(), JdbcStandIn.properties())) {
            assertThat(pool.getMaximumPoolSize()).isEqualTo(4);
            assertThat(pool.getMinimumIdle()).isEqualTo(1);
            assertThat(pool.isAutoCommit()).isFalse();
            assertThat(pool.isReadOnly()).as("agrees with the access of the driver").isTrue();
            assertThat(pool.getConnectionTimeout()).isEqualTo(10_000);
            assertThat(pool.getInitializationFailTimeout()).isNegative();
        }
    }

    @Test
    void missingSettingsAreNamedInsteadOfAConnection() {
        NativeProperties empty = bind(Map.of("nexus.native.host", " "));
        assertThat(empty.missing()).containsExactly("NEXUS_NATIVE_HOST", "NEXUS_NATIVE_USER",
                "NEXUS_NATIVE_PASSWORD or NEXUS_NATIVE_PASSWORD_FILE");
        assertThatThrownBy(() -> NativeConnections.of(empty).open()).isInstanceOf(NotConfiguredException.class)
                .hasMessageContaining("NEXUS_NATIVE_HOST, NEXUS_NATIVE_USER");
        assertThat(bind(COMPLETE).missing()).isEmpty();
    }

    @Test
    void aPasswordCanComeFromAFile(@TempDir Path directory) throws IOException {
        Path file = Files.writeString(directory.resolve("password"), "from-a-file\n");
        assertThat(SignOn.of("NXRUN", "", file.toString()).password()).isEqualTo("from-a-file");
        assertThatThrownBy(() -> SignOn.of("NXRUN", "both", file.toString())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> SignOn.of("NXRUN", null, directory.resolve("absent").toString()))
                .isInstanceOf(UncheckedIOException.class);
    }

    @Test
    void noTextShowsHostUserOrPassword() {
        NativeProperties properties = JdbcStandIn.properties();
        assertThat(properties + " " + properties.reset() + " " + properties.signOn())
                .doesNotContain("not-a-real-password", "NXRUN", "ibmi.invalid");
    }

    @Test
    void namesThatWouldChangeAStatementAreRefused() {
        assertThatThrownBy(() -> bind(Map.of("nexus.native.schema", "NXDATA.X(")))
                .hasRootCauseInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> bind(Map.of("nexus.native.reset.program-library", "lower")))
                .hasRootCauseInstanceOf(IllegalArgumentException.class);
    }

    /** A driver that fails and counts. */
    private static final class Failing extends AbstractDataSource {
        private final AtomicInteger attempts = new AtomicInteger();
        private final SQLException failure;

        private Failing(SQLException failure) {
            this.failure = failure;
        }

        @Override
        public Connection getConnection() throws SQLException {
            attempts.incrementAndGet();
            throw failure;
        }

        @Override
        public Connection getConnection(String user, String password) throws SQLException {
            return getConnection();
        }
    }

    @Test
    void aWrongPasswordIsUsedOnce() {
        Failing driver = new Failing(JdbcStandIn.refusedSignOn(AS400SecurityException.PASSWORD_INCORRECT));
        SignOnGuard guard = new SignOnGuard(driver);
        for (int attempt = 0; attempt < 5; attempt++) {
            assertThatThrownBy(guard::getConnection).satisfies(failure -> assertThat(NativeFailure.of(failure).reason())
                    .isEqualTo("The IBM i refused the sign-on: user profile or password is wrong."));
        }
        assertThat(driver.attempts).hasValue(1);
    }

    @Test
    void anIbmiThatIsAwayIsTriedAgain() {
        Failing driver = new Failing(new SQLException("no", "08001", new UnknownHostException("ibmi.invalid")));
        SignOnGuard guard = new SignOnGuard(driver);
        assertThatThrownBy(guard::getConnection).isInstanceOf(SQLException.class);
        assertThatThrownBy(guard::getConnection).isInstanceOf(SQLException.class);
        assertThat(driver.attempts).hasValue(2);
    }

    /** The pool repeats a failed connection in the background until the caller gives up. */
    @Test
    void thePoolDoesNotRepeatAWrongPassword() {
        Failing driver = new Failing(JdbcStandIn.refusedSignOn(AS400SecurityException.PASSWORD_INCORRECT));
        NativeProperties quick = bind(Map.of("nexus.native.connect-timeout", "1s"));
        try (HikariDataSource pool = NativeConnections.pool(new SignOnGuard(driver), quick)) {
            assertThatThrownBy(pool::getConnection).satisfies(failure -> assertThat(NativeFailure.of(failure).reason())
                    .isEqualTo("The IBM i refused the sign-on: user profile or password is wrong."));
        }
        assertThat(driver.attempts).hasValue(1);
    }

    /** The driver itself, without an IBM i: the exceptions it really throws are understood. */
    @ParameterizedTest
    @CsvSource(textBlock = """
            ibmi.invalid | The host name of the IBM i cannot be resolved.
            127.0.0.1    | The IBM i refused or dropped the connection.
            """, delimiter = '|')
    void theDriverNamesTheReasonWhenNobodyAnswers(String host, String reason) {
        AS400JDBCDataSource driver = NativeConnections.driver(bind(Map.of("nexus.native.host", host, "nexus.native.user", "NXRUN",
                "nexus.native.password", "not-a-real-password")));
        assertThatThrownBy(driver::getConnection).satisfies(failure -> {
            NativeFailure described = NativeFailure.of(failure);
            assertThat(described.reason()).isEqualTo(reason);
            assertThat(described.reached()).isFalse();
        });
    }
}
