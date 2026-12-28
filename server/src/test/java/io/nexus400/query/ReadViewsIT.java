package io.nexus400.query;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.contract.ContractFiles;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Compares the PostgreSQL views with the read contract both engines share. */
@SandboxTest
class ReadViewsIT {

    private record Contract(Map<String, String> types, Map<String, List<Column>> views) {
    }

    private record Column(String name, String type, boolean nullable) {
    }

    private static final Map<String, String> POSTGRES_TYPES = Map.of(
            "text", "text", "int", "integer", "bigint", "bigint", "money", "numeric(19,2)", "accrual", "numeric(19,6)",
            "rate", "numeric(15,6)", "date", "date", "timestamp", "timestamp without time zone");

    private static final Contract CONTRACT = ContractFiles.read("read-views.json", Contract.class);

    @Autowired
    private JdbcClient jdbc;

    @Test
    void theSchemaHoldsExactlyTheContractedViews() {
        List<String> views = jdbc.sql("select upper(table_name) from information_schema.views where table_schema = 'nexus'")
                .query(String.class).list();
        assertThat(views).containsExactlyInAnyOrderElementsOf(CONTRACT.views().keySet());
    }

    @TestFactory
    Stream<DynamicTest> everyViewHasTheContractedColumns() {
        return CONTRACT.views().entrySet().stream().map(view -> DynamicTest.dynamicTest(view.getKey(), () -> {
            assertThat(columns(view.getKey())).containsExactlyElementsOf(
                    view.getValue().stream().map(column -> column.name() + " " + POSTGRES_TYPES.get(column.type())).toList());
            for (Column column : view.getValue()) {
                if (!column.nullable()) {
                    assertThat(jdbc.sql("select count(*) from " + view.getKey() + " where " + column.name() + " is null")
                            .query(Long.class).single()).as(column.name()).isZero();
                }
            }
        }));
    }

    private List<String> columns(String view) {
        return jdbc.sql("""
                        select column_name || ' ' || case
                                   when data_type in ('character varying', 'character', 'text') then 'text'
                                   when data_type = 'numeric' then 'numeric(' || numeric_precision || ',' || numeric_scale || ')'
                                   else data_type end
                        from information_schema.columns
                        where table_schema = 'nexus' and table_name = ?
                        order by ordinal_position
                        """)
                .param(view.toLowerCase(Locale.ROOT))
                .query(String.class)
                .list();
    }
}
