package io.nexus400.reference.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.TransactionRetry.Attempts;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** A wait for a lock is limited and counts as a conflict. */
@SandboxTest
class LockTimeoutIT {

    @Autowired
    private Bank bank;
    @Autowired
    private TransactionRetry retry;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private DataSource dataSource;

    @Test
    void everyConnectionLimitsItsWaits() {
        assertThat(jdbc.sql("show lock_timeout").query(String.class).single()).isEqualTo("10s");
    }

    @Test
    void aLockThatIsNeverFreedExhaustsTheAttempts() throws SQLException {
        bank.reset();
        Attempts attempts = new Attempts();
        try (Connection opponent = dataSource.getConnection(); Statement statement = opponent.createStatement()) {
            opponent.setAutoCommit(false);
            statement.execute("select 1 from account where account_no = '001400000001' for update");
            assertThatExceptionOfType(NxException.class).isThrownBy(() -> retry.run(attempts, this::waitBriefly))
                    .satisfies(failure -> assertThat(failure.code()).isEqualTo(ErrorCode.CONCURRENCY_EXHAUSTED));
            opponent.rollback();
        }
        assertThat(attempts.count()).isEqualTo(3);
        assertThat(retry.run(new Attempts(), this::waitBriefly)).isEqualTo(1);
    }

    private int waitBriefly() {
        jdbc.sql("set local lock_timeout = '50ms'").update();
        return jdbc.sql("select 1 from account where account_no = '001400000001' for update").query(Integer.class).single();
    }
}
