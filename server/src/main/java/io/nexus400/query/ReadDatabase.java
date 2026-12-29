package io.nexus400.query;

import java.util.function.Function;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Access to the read views of contracts/read-views.json, whichever database holds them.
 *
 * <p>Queries name only those views and use SQL that PostgreSQL and Db2 for i both understand.
 */
public interface ReadDatabase {

    /** Runs the queries in one read-only transaction, so that everything they return belongs to the same moment. */
    <T> T read(Function<JdbcClient, T> queries);
}
