package io.nexus400.reference.schema;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.ValidateResult;
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationStrategy;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Compares the schema with the migrations when the server starts, and changes nothing.
 *
 * <p>A login that could change the schema could also switch off the triggers that keep journals append-only. The server refuses it.
 */
@Component
class SchemaCheck implements FlywayMigrationStrategy {

    private static final String HELP = " See server/docs/operation.md.";

    @Override
    public void migrate(Flyway flyway) {
        if (ownsSchema(JdbcClient.create(flyway.getConfiguration().getDataSource()))) {
            throw new IllegalStateException("The login of the server has the rights of the owner of the schema. Give it the one of the "
                    + "running server." + HELP);
        }
        ValidateResult found = flyway.validateWithResult();
        if (!found.validationSuccessful) {
            throw new IllegalStateException("The schema does not fit this server. Run the command migrate first." + HELP + " "
                    + found.getAllErrorMessages());
        }
    }

    private static boolean ownsSchema(JdbcClient jdbc) {
        return jdbc.sql("select pg_has_role(nspowner, 'member') from pg_namespace where nspname = current_schema()")
                .query(Boolean.class).optional().orElse(false);
    }
}
