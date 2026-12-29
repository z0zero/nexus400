package io.nexus400.support;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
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
        return overtakes(dataSource, List.of(work), changes).getFirst();
    }

    /** The works queue up in the given order: the next one starts when the one before it waits. */
    public static <T> List<T> overtakes(DataSource dataSource, List<Callable<T>> works, String... changes) throws Exception {
        try (Connection rival = dataSource.getConnection(); Statement statement = rival.createStatement();
                ExecutorService pool = Executors.newFixedThreadPool(works.size())) {
            rival.setAutoCommit(false);
            for (String change : changes) {
                statement.execute(change);
            }
            List<Future<T>> results = new ArrayList<>();
            for (Callable<T> work : works) {
                results.add(pool.submit(work));
                awaitBlocked(dataSource, results);
            }
            rival.commit();
            List<T> answers = new ArrayList<>();
            for (Future<T> result : results) {
                answers.add(result.get());
            }
            return answers;
        }
    }

    private static void awaitBlocked(DataSource dataSource, List<? extends Future<?>> works) throws SQLException, InterruptedException {
        long deadline = System.nanoTime() + PATIENCE.toNanos();
        try (Connection observer = dataSource.getConnection(); Statement statement = observer.createStatement()) {
            while (waiting(statement) < works.size()) {
                if (works.stream().anyMatch(Future::isDone) || System.nanoTime() > deadline) {
                    throw new AssertionError("The work never waited for the lock of its rival");
                }
                Thread.sleep(10);
            }
        }
    }

    private static int waiting(Statement statement) throws SQLException {
        try (ResultSet waiting = statement.executeQuery(
                "select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")) {
            waiting.next();
            return waiting.getInt(1);
        }
    }
}
