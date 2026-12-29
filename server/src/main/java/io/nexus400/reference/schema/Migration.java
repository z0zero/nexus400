package io.nexus400.reference.schema;

import org.flywaydb.core.Flyway;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.context.ConfigurableApplicationContext;

/**
 * The command "migrate": applies the migrations as the owner of the schema and ends.
 *
 * <p>It is a process of its own, so that the running server never holds the password of the owner.
 */
public final class Migration {

    /** First argument of the program. The profile of the same name brings the login of the owner. */
    public static final String COMMAND = "migrate";

    private static final Logger LOG = LoggerFactory.getLogger(Migration.class);

    @ImportAutoConfiguration({DataSourceAutoConfiguration.class, FlywayAutoConfiguration.class})
    static class Context {
    }

    private Migration() {
    }

    public static void run(String... arguments) {
        try (ConfigurableApplicationContext context = new SpringApplicationBuilder(Context.class)
                .web(WebApplicationType.NONE).profiles(COMMAND).run(arguments)) {
            LOG.info("The schema is at version {}", context.getBean(Flyway.class).info().getInfoResult().schemaVersion);
        }
    }
}
