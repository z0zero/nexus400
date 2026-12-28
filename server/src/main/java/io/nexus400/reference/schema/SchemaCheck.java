package io.nexus400.reference.schema;

import java.util.Set;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.CoreErrorCode;
import org.flywaydb.core.api.ErrorCode;
import org.flywaydb.core.api.output.ValidateResult;
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationStrategy;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Compares the schema and the rights of the login with what the server needs when it starts, and changes nothing.
 *
 * <p>A login that could change the schema could also switch off the triggers that keep journals append-only. The server refuses it.
 */
@Component
class SchemaCheck implements FlywayMigrationStrategy {

    private static final Set<ErrorCode> SOLVED_BY_MIGRATE = Set.of(CoreErrorCode.SCHEMA_DOES_NOT_EXIST,
            CoreErrorCode.RESOLVED_VERSIONED_MIGRATION_NOT_APPLIED, CoreErrorCode.RESOLVED_REPEATABLE_MIGRATION_NOT_APPLIED,
            CoreErrorCode.OUTDATED_REPEATABLE_MIGRATION);

    private record Login(boolean ownsSchema, boolean inGroup, boolean createsTemporaryTables, boolean barredFromSchema) {
    }

    @Override
    public void migrate(Flyway flyway) {
        Login login = login(JdbcClient.create(flyway.getConfiguration().getDataSource()));
        if (login.ownsSchema()) {
            throw refusal("The login of the server has the rights of the owner of the schema. Give it the one of the running server.");
        }
        if (!login.inGroup() || login.createsTemporaryTables()) {
            throw refusal("The login of the server is no member of nexus_engine or may create temporary tables. An administrator has to "
                    + "run deploy/postgres/10-roles.sh for this database.");
        }
        if (login.barredFromSchema()) {
            throw refusal("The server has no rights in the schema yet. Run the command migrate first.");
        }
        ValidateResult found = flyway.validateWithResult();
        if (!found.validationSuccessful) {
            throw refusal(solvedByMigrate(found) ? "The schema is behind this server. Run the command migrate first."
                    : "The schema belongs to another version of the server. Start that one, the command migrate cannot go back.",
                    found.getAllErrorMessages());
        }
    }

    private static boolean solvedByMigrate(ValidateResult found) {
        return found.invalidMigrations.stream().allMatch(migration -> SOLVED_BY_MIGRATE.contains(migration.errorDetails.errorCode));
    }

    private static Login login(JdbcClient jdbc) {
        return jdbc.sql("""
                        select exists (select from pg_namespace where nspname = 'nexus' and pg_has_role(nspowner, 'member')) as owns_schema,
                               exists (select from pg_roles where rolname = 'nexus_engine' and pg_has_role(oid, 'member')) as in_group,
                               has_database_privilege(current_database(), 'temporary') as creates_temporary_tables,
                               exists (select from pg_namespace where nspname = 'nexus' and not has_schema_privilege(oid, 'usage'))
                                   as barred_from_schema
                        """)
                .query(Login.class).single();
    }

    private static IllegalStateException refusal(String reason) {
        return refusal(reason, "");
    }

    private static IllegalStateException refusal(String reason, String details) {
        return new IllegalStateException(reason + " See server/docs/operation.md. " + details);
    }
}
