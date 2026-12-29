package io.nexus400.reference.platform;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Locks on a name, held until the transaction ends. They stand in for a row lock where the login of the server has no right to
 * change the row, because PostgreSQL gives row locks only to somebody who has it.
 */
@Component
public class NamedLocks {

    private final JdbcClient jdbc;

    NamedLocks(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** @param kind sort of the locked thing. The space after it keeps the name apart from every request key, which has none. */
    public void take(String kind, String name) {
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended(?, 0))").param(kind + " " + name).query((row, number) -> number).single();
    }
}
