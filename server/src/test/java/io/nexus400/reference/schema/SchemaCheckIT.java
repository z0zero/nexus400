package io.nexus400.reference.schema;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.support.Database;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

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
        return Flyway.configure().dataSource(login).schemas("nexus").table(history).load();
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
