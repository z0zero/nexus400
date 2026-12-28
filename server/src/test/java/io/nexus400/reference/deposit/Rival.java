package io.nexus400.reference.deposit;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import javax.sql.DataSource;

/**
 * A transaction that gets to the rows first. The work under test runs into its locks, and only then the rival commits. What the
 * work decides afterwards shows whether it looked at the rows before or after it had the lock.
 */
public final class Rival {

    private static final Duration PATIENCE = Duration.ofSeconds(8);

    private Rival() {
    }

    public static <T> T overtakes(DataSource dataSource, Callable<T> work, String... changes) throws Exception {
        try (Connection rival = dataSource.getConnection(); Statement statement = rival.createStatement();
                ExecutorService pool = Executors.newSingleThreadExecutor()) {
            rival.setAutoCommit(false);
            for (String change : changes) {
                statement.execute(change);
            }
            Future<T> result = pool.submit(work);
            awaitBlocked(dataSource, result);
            rival.commit();
            return result.get();
        }
    }

    private static void awaitBlocked(DataSource dataSource, Future<?> work) throws SQLException, InterruptedException {
        long deadline = System.nanoTime() + PATIENCE.toNanos();
        try (Connection observer = dataSource.getConnection(); Statement statement = observer.createStatement()) {
            while (!waitsForLock(statement)) {
                if (work.isDone() || System.nanoTime() > deadline) {
                    throw new AssertionError("The work never waited for the lock of its rival");
                }
                Thread.sleep(10);
            }
        }
    }

    private static boolean waitsForLock(Statement statement) throws SQLException {
        try (ResultSet waiting = statement.executeQuery(
                "select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")) {
            waiting.next();
            return waiting.getInt(1) > 0;
        }
    }
}
