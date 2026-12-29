package io.nexus400.reference.schema;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Database;
import java.util.List;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.simple.JdbcClient;

/** What the migrations after version 9 make of a bank that an earlier server has written. */
class StoredValuesMigrationIT {

    private static final Database DATABASE = new Database();
    private static final String EARLIER = "earlier";

    @BeforeAll
    static void start() {
        DATABASE.start();
    }

    @AfterAll
    static void stop() {
        DATABASE.stop();
    }

    private static FluentConfiguration migrations() {
        return Flyway.configure().dataSource(in(DATABASE.owner())).schemas("nexus").ignoreMigrationPatterns("repeatable:missing");
    }

    private static PGSimpleDataSource in(PGSimpleDataSource login) {
        login.setDatabaseName(EARLIER);
        return login;
    }

    @Test
    void valuesOfEarlierVersionsGetTheFormOfTheContract() throws Exception {
        DATABASE.execInContainer("sh", "-c", "NEXUS_DB_NAME=" + EARLIER + " sh /docker-entrypoint-initdb.d/10-roles.sh");
        migrations().target("9").load().migrate();
        writeAsVersion9();

        migrations().load().migrate();

        JdbcClient bank = JdbcClient.create(in(DATABASE.owner()));
        assertThat(rows(bank, "select concat_ws('|', cif_no, coalesce(email, 'none'), coalesce(phone, 'none')) from customer order by cif_no"))
                .containsExactly("0010000001|a@example.invalid|none", "0010000002|none|SYN-2", "0010000003|b@example.invalid|SYN-3");
        assertThat(rows(bank, "select gl_code || ' ' || closing_balance from gl_snapshot")).containsExactly("1010 5.00");
        assertThat(rows(bank, "select concat_ws('|', type, source_ref, coalesce(resolution_note, 'none')) from exception_item order by detail"))
                .containsExactly("CASH_DIFFERENCE|NX2|Counted again", "RAIL_TIMEOUT|PO1|none");
        assertThat(rows(bank, "select parameter_key || ' ' || parameter_value from parameter order by parameter_key"))
                .containsExactly("amount 500.00", "count 7", "rate 20.500000");
    }

    private static List<String> rows(JdbcClient bank, String sql) {
        return bank.sql(sql).query(String.class).list();
    }

    /** Without foreign keys and triggers, because only the converted columns matter here. */
    private static void writeAsVersion9() {
        PGSimpleDataSource source = in(DATABASE.administrator());
        source.setOptions("-c session_replication_role=replica -c search_path=nexus");
        JdbcClient bank = JdbcClient.create(source);
        bank.sql("""
                insert into customer (cif_no, branch_code, name, type, risk_rating, email, phone, opened_on) values
                    ('0010000001', '001', 'One', 'INDIVIDUAL', 'LOW', 'a@example.invalid', '', '2026-01-29'),
                    ('0010000002', '001', 'Two', 'INDIVIDUAL', 'LOW', '', 'SYN-2', '2026-01-29'),
                    ('0010000003', '001', 'Three', 'INDIVIDUAL', 'LOW', 'b@example.invalid', 'SYN-3', '2026-01-29')
                """).update();
        bank.sql("""
                insert into gl_snapshot (business_date, batch_kind, branch_code, gl_code, currency, closing_balance) values
                    ('2026-01-30', 'EOD', '001', '1010', 'IDR', 5), ('2026-01-30', 'EOD', '001', '1020', 'IDR', 0)
                """).update();
        bank.sql("""
                insert into journal (journal_no, txn_code, business_date, value_date, origin_branch, channel, maker, amount, currency,
                                     line_count, till_id) values
                    (1, 'TIL', '2026-01-30', '2026-01-30', '001', 'TELLER', 'TELLER01', 5, 'IDR', 2, 'TL1'),
                    (2, 'TIC', '2026-01-30', '2026-01-30', '001', 'TELLER', 'TELLER01', 5, 'IDR', 2, 'TL1')
                """).update();
        bank.sql("""
                insert into exception_item (type, business_date, source_ref, detail, status, resolved_by, resolved_at, resolution_note) values
                    ('CASH_DIFFERENCE', '2026-01-30', 'TL1', '1', 'RESOLVED', 'OPER01', now(), 'Counted again'),
                    ('RAIL_TIMEOUT', '2026-01-30', 'PO1', '2', 'RESOLVED', 'OPER01', now(), 'Closed by the resolution of the order')
                """).update();
        bank.sql("""
                insert into parameter (parameter_key, parameter_value, parameter_type, min_value, max_value, description) values
                    ('rate', '0020.5', 'RATE', null, null, 'Rate'), ('amount', '500', 'MONEY_IDR', null, null, 'Amount'),
                    ('count', '007', 'INTEGER', 1, 9999, 'Count')
                """).update();
    }
}
