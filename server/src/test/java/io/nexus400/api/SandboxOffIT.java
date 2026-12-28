package io.nexus400.api;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.identity.StaffDirectory;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.support.Api;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** The default configuration on an empty database: no demo users, no demo data and no way to erase a ledger. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({SandboxOffIT.EmptyDatabase.class, Api.class})
class SandboxOffIT {

    @TestConfiguration(proxyBeanMethods = false)
    static class EmptyDatabase {

        @Bean
        @ServiceConnection
        PostgreSQLContainer postgres() {
            return new PostgreSQLContainer("postgres:17-alpine");
        }
    }

    @Autowired
    private ApplicationContext context;
    @Autowired
    private StaffDirectory staff;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Api api;

    @Test
    void nothingOfTheSandboxExists() {
        assertThat(context.getBeanNamesForType(SandboxControl.class)).isEmpty();
        assertThat(staff.find("TELLER01")).isEmpty();
        api.login("TELLER01", Api.PASSWORD).expectError(401, "UNAUTHENTICATED");
        assertThat(jdbc.sql("select routine_name from information_schema.routines where routine_schema = 'nexus'").query(String.class).list())
                .isNotEmpty().doesNotContain("sandbox_truncate");
        assertThat(List.of("journal", "account", "customer")).allSatisfy(table ->
                assertThat(jdbc.sql("select count(*) from " + table).query(Long.class).single()).isZero());
    }
}
