package io.nexus400.reference.platform;

import java.sql.SQLException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.TransactionSystemException;

/** Recognises a connection that broke. */
public final class LostConnection {

    /** Class 08 is a connection exception. PostgreSQL reports a terminated session as 57P01 to 57P03. */
    private static final String CONNECTION_CLASS = "08";
    private static final String TERMINATED_CLASS = "57P";

    private LostConnection() {
    }

    /**
     * True when the connection broke after work had been sent. The database may have committed before it broke, so nobody may claim
     * that nothing was posted. Without a connection from the start, nothing was sent.
     */
    public static boolean leavesOutcomeOpen(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof CannotCreateTransactionException) {
                return false;
            }
            // The commit or the rollback failed. After a broken commit Spring tries a rollback, and its failure replaces the first one.
            if (cause instanceof TransactionSystemException || isBroken(cause)) {
                return true;
            }
        }
        return false;
    }

    /** True when the connection broke at any moment, also while the transaction began. */
    static boolean caused(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (isBroken(cause)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isBroken(Throwable cause) {
        return cause instanceof SQLException sql && sql.getSQLState() != null
                && (sql.getSQLState().startsWith(CONNECTION_CLASS) || sql.getSQLState().startsWith(TERMINATED_CLASS));
    }
}
