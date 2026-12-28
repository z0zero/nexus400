package io.nexus400.reference.platform;

import static org.assertj.core.api.Assertions.assertThat;

import com.zaxxer.hikari.HikariDataSource;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** What a query answers when the pool has no living connection for it. */
@SandboxTest
class PostgresReadDatabaseIT {

    private static final String ACCOUNT = "/api/v1/accounts/{accountNo}";
    private static final String ACCOUNT_NO = "001400000001";

    @Autowired
    private Bank bank;
    @Autowired
    private Api api;
    @Autowired
    private HikariDataSource pool;
    @Autowired
    private PostgreSQLContainer database;

    private final List<Connection> taken = new ArrayList<>();
    private Connection administrator;

    @BeforeEach
    void signInBefore() throws SQLException {
        bank.reset();
        api.token(Bank.TELLER);
        administrator = DriverManager.getConnection(database.getJdbcUrl(), database.getUsername(), database.getPassword());
    }

    @AfterEach
    void giveBack() throws SQLException {
        administrate("alter role " + pool.getUsername() + " login");
        administrator.close();
        for (Connection connection : taken) {
            connection.close();
        }
    }

    private void administrate(String sql) throws SQLException {
        try (Statement statement = administrator.createStatement()) {
            statement.execute(sql);
        }
    }

    private void take(int count) throws SQLException {
        for (int index = 0; index < count; index++) {
            taken.add(pool.getConnection());
        }
    }

    /** The pool trusts a connection that was in use half a second ago, so the first query after a restart meets a dead one. */
    private void endEverySession() throws SQLException {
        take(5);
        for (Connection connection : taken) {
            connection.close();
        }
        administrate("select pg_terminate_backend(pid, 5000) from pg_stat_activity where datname = current_database() "
                + "and pid <> pg_backend_pid()");
    }

    @Test
    void aQueryIsAskedAgainWhenItsConnectionDied() throws SQLException {
        endEverySession();
        assertThat(api.get(Bank.TELLER, ACCOUNT, ACCOUNT_NO).expect(200).text("/accountNo")).isEqualTo(ACCOUNT_NO);
    }

    @Test
    void aSignInIsAskedAgainAsWell() throws SQLException {
        endEverySession();
        api.login(Bank.TELLER, Api.PASSWORD).expect(200);
    }

    @Test
    void theAnswerSaysThatTheDatabaseIsAwayAndTheNextOneThatItIsBack() throws SQLException {
        administrate("alter role " + pool.getUsername() + " nologin");
        endEverySession();
        Api.Answer away = api.get(Bank.TELLER, ACCOUNT, ACCOUNT_NO).expectError(500, "INTERNAL_ERROR");
        assertThat(away.text("/error/detail")).isEqualTo("The database is not reachable.");

        administrate("alter role " + pool.getUsername() + " login");
        api.get(Bank.TELLER, ACCOUNT, ACCOUNT_NO).expect(200);
    }

    @Test
    void theAnswerSaysThatEveryConnectionIsInUse() throws SQLException {
        take(pool.getMaximumPoolSize());
        Api.Answer busy = api.get(Bank.TELLER, ACCOUNT, ACCOUNT_NO).expectError(500, "INTERNAL_ERROR");
        assertThat(busy.text("/error/detail")).isEqualTo("No database connection became free in time.");
    }
}
