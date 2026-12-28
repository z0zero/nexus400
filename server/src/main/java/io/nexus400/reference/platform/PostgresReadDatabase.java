package io.nexus400.reference.platform;

import io.nexus400.query.ReadDatabase;
import java.util.function.Function;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Component
class PostgresReadDatabase implements ReadDatabase {

    private final JdbcClient jdbc;
    private final TransactionTemplate snapshot;

    PostgresReadDatabase(JdbcClient jdbc, PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.snapshot = new TransactionTemplate(transactionManager);
        this.snapshot.setReadOnly(true);
        this.snapshot.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
    }

    @Override
    public <T> T read(Function<JdbcClient, T> queries) {
        return snapshot.execute(status -> queries.apply(jdbc));
    }
}
