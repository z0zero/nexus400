package io.nexus400.support;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * One database server for the whole test run. A short deadlock timeout keeps the deadlock tests quick. The standby does not exist, and
 * only a transaction that asks for it waits for its confirmation: {@link LostAnswers} uses that.
 */
@TestConfiguration(proxyBeanMethods = false)
public class PostgresContainer {

    private static final PostgreSQLContainer SHARED = new PostgreSQLContainer("postgres:17-alpine")
            .withCommand("postgres", "-c", "deadlock_timeout=200ms", "-c", "max_connections=150",
                    "-c", "synchronous_commit=local", "-c", "synchronous_standby_names=absent");

    @Bean
    @ServiceConnection
    PostgreSQLContainer postgres() {
        return SHARED;
    }
}
