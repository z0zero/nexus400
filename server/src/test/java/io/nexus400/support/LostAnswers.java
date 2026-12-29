package io.nexus400.support;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;

/**
 * Loses the answer to chosen commits, as a network does that breaks at the wrong moment: PostgreSQL has committed, the client only
 * sees a closed connection.
 *
 * <p>The commit waits for a standby that does not exist (see {@link PostgresContainer}). PostgreSQL has made it durable by then, so
 * a session that is ended while it waits has committed and never says so.
 */
public final class LostAnswers implements AutoCloseable {

    private final DataSource dataSource;
    private final ExecutorService pool = Executors.newSingleThreadExecutor();
    private final AtomicInteger count = new AtomicInteger();
    private volatile boolean open = true;

    private LostAnswers(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    /**
     * @param database gives an administrator, because the server may neither create a trigger nor end the session of somebody else
     * @param event change that marks a commit, for example "insert on journal"
     * @param condition what has to be true of the changed row, for example "new.txn_code = 'TRF'"
     */
    public static LostAnswers after(Database database, String event, String condition) throws SQLException {
        LostAnswers answers = new LostAnswers(database.administrator());
        answers.execute("""
                create function test_lose_answer() returns trigger language plpgsql as
                $$ begin perform set_config('synchronous_commit', 'on', true); return null; end $$""");
        answers.execute("create trigger test_lose_answer after " + event + " for each row when (" + condition
                + ") execute function test_lose_answer()");
        answers.pool.submit(answers::endWaitingSessions);
        return answers;
    }

    /** How many answers were lost so far. */
    public int count() {
        return count.get();
    }

    private Void endWaitingSessions() throws SQLException, InterruptedException {
        try (Connection connection = dataSource.getConnection(); Statement statement = connection.createStatement()) {
            while (open) {
                try (ResultSet ended = statement.executeQuery(
                        "select pg_terminate_backend(pid, 5000) from pg_stat_activity where wait_event = 'SyncRep'")) {
                    while (ended.next()) {
                        count.incrementAndGet();
                    }
                }
                Thread.sleep(2);
            }
        }
        return null;
    }

    private void execute(String sql) throws SQLException {
        try (Connection connection = dataSource.getConnection(); Statement statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }

    @Override
    public void close() throws SQLException {
        execute("drop function if exists test_lose_answer() cascade");
        open = false;
        pool.close();
    }
}
