package io.nexus400.reference.platform;

import io.nexus400.core.platform.DatabaseInfo;
import io.nexus400.core.platform.NativeStatus;
import io.nexus400.core.platform.Platform;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class ReferencePlatform implements Platform {

    private final JdbcClient jdbc;

    ReferencePlatform(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public DatabaseInfo database() {
        try {
            return new DatabaseInfo("PostgreSQL", jdbc.sql("show server_version").query(String.class).single());
        } catch (DataAccessException unreachable) {
            return new DatabaseInfo("PostgreSQL", null);
        }
    }

    @Override
    public NativeStatus nativeStatus() {
        return NativeStatus.notConfigured("The server runs the reference engine.");
    }
}
