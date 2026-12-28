package io.nexus400.reference.batch;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Two real processes on one database. One of them is killed inside a batch step, the other one takes over. */
@SandboxTest
@Import(EmptySteps.class)
class KilledProcessIT {

    private static final Duration START_UP = Duration.ofSeconds(90);

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private DataSource dataSource;
    @Autowired
    private PostgreSQLContainer database;

    private CommandResult endOfDay() {
        return bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", "EOD", "businessDate", "2026-01-30"));
    }

    private Process startOther() throws IOException {
        ProcessBuilder builder = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "-cp", System.getProperty("java.class.path"), BatchProcess.class.getName(),
                "--spring.profiles.active=sandbox", "--server.port=0", "--management.server.port=0")
                .redirectErrorStream(true).redirectOutput(new File("target/killed-process.log"));
        builder.environment().putAll(Map.of("NEXUS_DB_HOST", database.getHost(),
                "NEXUS_DB_PORT", database.getFirstMappedPort().toString(), "NEXUS_DB_NAME", database.getDatabaseName(),
                "NEXUS_DB_USER", database.getUsername(), "NEXUS_DB_PASSWORD", database.getPassword()));
        return builder.start();
    }

    private long count(String locks) {
        return jdbc.sql("select count(*) from pg_locks where " + locks).query(Long.class).single();
    }

    private String step(StepName name) {
        return jdbc.sql("select status || ' ' || attempt_count from batch_step where step_name = ?").param(name.name())
                .query(String.class).single();
    }

    @Test
    void theOtherProcessFinishesWhatAKilledOneBegan() throws IOException, InterruptedException, SQLException {
        bank.reset();
        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "100000000.00")));
        Process other;
        try (Connection obstacle = dataSource.getConnection(); Statement statement = obstacle.createStatement()) {
            obstacle.setAutoCommit(false);
            statement.execute("lock table gl_snapshot in access exclusive mode");
            other = startOther();
            try {
                await().atMost(START_UP).until(() -> count("relation = 'nexus.gl_snapshot'::regclass and not granted") == 1);
                assertRefused(endOfDay(), ErrorCode.BATCH_SEQUENCE);
            } finally {
                other.destroyForcibly();
            }
            assertThat(other.waitFor(10, TimeUnit.SECONDS)).isTrue();
            obstacle.rollback();
        }
        await().until(() -> count("locktype = 'advisory'") == 0);
        assertThat(step(StepName.RECONCILE)).isEqualTo("COMPLETED 1");
        assertThat(step(StepName.GL_SNAPSHOT)).isEqualTo("RUNNING 1");
        assertThat(bank.count("gl_snapshot")).isZero();

        assertCompleted(endOfDay());
        assertThat(step(StepName.RECONCILE)).isEqualTo("COMPLETED 1");
        assertThat(step(StepName.GL_SNAPSHOT)).isEqualTo("COMPLETED 2");
        assertThat(bank.count("gl_snapshot")).isPositive();
        assertThat(bank.count("recon_run")).isEqualTo(1);
    }
}
