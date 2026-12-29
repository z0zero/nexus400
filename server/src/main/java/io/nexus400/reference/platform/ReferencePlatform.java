package io.nexus400.reference.platform;

import io.nexus400.core.platform.DatabaseInfo;
import io.nexus400.core.platform.NativeStatus;
import io.nexus400.core.platform.Platform;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class ReferencePlatform implements Platform {

    private final DatabaseInfo database;

    /** The server does not start without its database, so asking once is enough and nobody waits for the answer later. */
    ReferencePlatform(JdbcClient jdbc) {
        this.database = new DatabaseInfo("PostgreSQL", jdbc.sql("show server_version").query(String.class).single());
    }

    @Override
    public DatabaseInfo database() {
        return database;
    }

    @Override
    public NativeStatus nativeStatus() {
        return NativeStatus.notConfigured("The server runs the reference engine.");
    }
}
