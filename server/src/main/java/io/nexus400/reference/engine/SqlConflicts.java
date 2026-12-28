package io.nexus400.reference.engine;

import java.sql.SQLException;
import java.util.Set;

/** Recognises the two PostgreSQL outcomes that a fresh attempt can cure: deadlock victim and serialization failure. */
final class SqlConflicts {

    private static final Set<String> RETRYABLE_STATES = Set.of("40P01", "40001");

    private SqlConflicts() {
    }

    static boolean isConflict(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException sql && sql.getSQLState() != null && RETRYABLE_STATES.contains(sql.getSQLState())) {
                return true;
            }
        }
        return false;
    }
}
