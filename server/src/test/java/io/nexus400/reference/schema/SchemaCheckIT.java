package io.nexus400.reference.schema;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.support.Database;
import javax.sql.DataSource;
import org.assertj.core.api.ThrowableAssertAlternative;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.testcontainers.containers.Container;

/** What the command "migrate" does to a database, and which ones the server refuses. */
class SchemaCheckIT {

    private static final Database DATABASE = new Database();

    private final SchemaCheck check = new SchemaCheck();

    @BeforeAll
    static void start() {
        DATABASE.start();
    }

    @AfterAll
    static void stop() {
        DATABASE.stop();
    }

    private static Flyway migrations(DataSource login, String history) {
        return Flyway.configure().dataSource(login).schemas("nexus").table(history).ignoreMigrationPatterns("repeatable:missing").load();
    }

    private ThrowableAssertAlternative<?> assertRefused(String help) {
        return assertThatIllegalStateException()
                .isThrownBy(() -> check.migrate(migrations(DATABASE.server(), "flyway_schema_history"))).withMessageContaining(help);
    }

    @Test
    void theServerAcceptsWhatTheOwnerMigrated() {
        check.migrate(migrations(DATABASE.server(), "flyway_schema_history"));
    }

    @Test
    void aLoginThatCouldChangeTheSchemaIsRefused() {
        assertThatIllegalStateException().isThrownBy(() -> check.migrate(migrations(DATABASE.owner(), "flyway_schema_history")))
                .withMessageContaining("rights of the owner");
        assertThatIllegalStateException().isThrownBy(() -> check.migrate(migrations(DATABASE.administrator(), "flyway_schema_history")))
                .withMessageContaining("rights of the owner");
    }

    /** With another table for its history the database looks as if no migration had ever run. */
    @Test
    void aSchemaThatIsBehindIsRefused() {
        assertThatIllegalStateException().isThrownBy(() -> check.migrate(migrations(DATABASE.server(), "other_history")))
                .withMessageContaining("Run the command migrate first.");
    }

    /** Between the role script and the first migration that grants something, the login does not even see the schema. */
    @Test
    void aSchemaWithoutAnyRightForTheServerIsBehindToo() {
        JdbcClient owner = JdbcClient.create(DATABASE.owner());
        owner.sql("revoke usage on schema nexus from nexus_engine").update();
        try {
            assertRefused("Run the command migrate first.");
        } finally {
            owner.sql("grant usage on schema nexus to nexus_engine").update();
        }
    }

    /** Going back to an older server. The command migrate of that one would only fail too. */
    @Test
    void aSchemaOfAnotherVersionIsRefusedWithoutSendingTheOperatorToMigrate() {
        JdbcClient owner = JdbcClient.create(DATABASE.owner());
        owner.sql("""
                insert into flyway_schema_history (installed_rank, version, description, type, script, installed_by, execution_time, success)
                values (999, '999', 'next', 'SQL', 'V999__next.sql', 'nexus400', 1, true)
                """).update();
        try {
            assertRefused("another version of the server").withMessageContaining("999").withMessageNotContaining("Run the command");
        } finally {
            owner.sql("delete from flyway_schema_history where version = '999'").update();
        }
    }

    @Test
    void aLoginWithWrongRightsIsSentToTheRoleScript() {
        JdbcClient administrator = JdbcClient.create(DATABASE.administrator());
        administrator.sql("grant temporary on database " + Database.NAME + " to public").update();
        try {
            assertRefused("10-roles.sh");
        } finally {
            administrator.sql("revoke temporary on database " + Database.NAME + " from public").update();
        }
        administrator.sql("revoke nexus_engine from " + Database.LOGIN).update();
        try {
            assertRefused("10-roles.sh");
        } finally {
            administrator.sql("grant nexus_engine to " + Database.LOGIN).update();
        }
    }

    /** The rights on a database are not part of a dump, so they have to come from the role script. */
    @Test
    void aRestoredDatabaseIsAsWellProtected() throws Exception {
        inContainer("NEXUS_DB_NAME=restored sh /docker-entrypoint-initdb.d/10-roles.sh");
        inContainer("pg_dump --username nexus400 --format custom nexus400 > /tmp/nexus400.dump");
        inContainer("pg_restore --username nexus400 --dbname restored --exit-on-error /tmp/nexus400.dump");
        PGSimpleDataSource login = DATABASE.server();
        login.setDatabaseName("restored");
        check.migrate(migrations(login, "flyway_schema_history"));
    }

    private static void inContainer(String command) throws Exception {
        Container.ExecResult result = DATABASE.execInContainer("sh", "-c", command);
        assertThat(result.getExitCode()).as("%s", result).isZero();
    }

    @Test
    void onlyADatabaseWithoutABankBecomesASandbox() {
        JdbcClient owner = JdbcClient.create(DATABASE.owner());
        owner.sql("insert into branch (code, name, city, kind) values ('000', 'Head office', 'Jakarta', 'HEAD_OFFICE')").update();
        assertThatThrownBy(() -> DATABASE.migrate("sandbox")).hasStackTraceContaining("holds a bank that is no sandbox");
        assertThat(owner.sql("select to_regprocedure('sandbox_truncate()') is null and to_regclass('sandbox_seed') is null")
                .query(Boolean.class).single()).isTrue();

        owner.sql("delete from branch").update();
        DATABASE.migrate("sandbox");
        assertThat(owner.sql("select shobj_description(oid, 'pg_database') from pg_database where datname = current_database()")
                .query(String.class).single()).isEqualTo("Nexus400 sandbox");
    }
}
