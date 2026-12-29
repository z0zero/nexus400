package io.nexus400.reference.engine;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.parameter.ParameterStore;
import io.nexus400.reference.platform.ConnectionPool;
import io.nexus400.reference.platform.DatabaseAwayException;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs work in a transaction and starts it over when the database picked it as deadlock or serialization victim. */
@Component
public class TransactionRetry {

    private static final Logger LOG = LoggerFactory.getLogger(TransactionRetry.class);
    private static final int MIN_DELAY_MS = 5;
    private static final int MAX_DELAY_MS = 40;

    private final TransactionTemplate transactions;
    private final TransactionTemplate separateTransactions;
    private final ConnectionPool pool;
    private final ParameterStore parameters;

    TransactionRetry(PlatformTransactionManager transactionManager, ConnectionPool pool, ParameterStore parameters) {
        this.transactions = new TransactionTemplate(transactionManager);
        this.separateTransactions = new TransactionTemplate(transactionManager);
        this.separateTransactions.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.pool = pool;
        this.parameters = parameters;
    }

    /** Counts the attempts of one transaction, so a refusal can report them as well. */
    public static final class Attempts {
        private int count;

        public int count() {
            return Math.max(count, 1);
        }
    }

    public <T> T run(Attempts attempts, Supplier<T> work) {
        return run(transactions, attempts, work);
    }

    /** Commits independently of the transaction the caller is in, which keeps its own locks meanwhile. */
    public <T> T runSeparately(Supplier<T> work) {
        return run(separateTransactions, new Attempts(), work);
    }

    private <T> T run(TransactionTemplate transactions, Attempts attempts, Supplier<T> work) {
        for (int attempt = 1; ; attempt++) {
            attempts.count++;
            try {
                return transactions.execute(status -> work.get());
            } catch (RuntimeException failure) {
                if (pool.wasCrowded(failure)) {
                    throw new NxException(ErrorCode.CONCURRENCY_EXHAUSTED, null, "No database connection became free in time.", failure);
                }
                if (pool.wasWithoutDatabase(failure)) {
                    throw new DatabaseAwayException(failure);
                }
                if (!SqlConflicts.isConflict(failure)) {
                    throw failure;
                }
                LOG.info("Attempt {} lost a database conflict: {}", attempt, failure.getMessage());
                if (attempt >= parameters.integer(ParameterStore.RETRY_MAX_ATTEMPTS)) {
                    throw new NxException(ErrorCode.CONCURRENCY_EXHAUSTED, null, attempt + " attempts.", failure);
                }
                pause(attempt);
            }
        }
    }

    private static void pause(int attempt) {
        try {
            Thread.sleep(ThreadLocalRandom.current().nextLong(MIN_DELAY_MS, MAX_DELAY_MS + 1L) * attempt);
        } catch (InterruptedException interruption) {
            Thread.currentThread().interrupt();
            throw new NxException(ErrorCode.CONCURRENCY_EXHAUSTED, null, "Interrupted while waiting to retry.", interruption);
        }
    }
}
