package io.nexus400.nativeibmi;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.Types;
import java.util.Map;
import java.util.function.UnaryOperator;
import javax.sql.DataSource;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * PostgreSQL in the place of Db2 for i: a real driver, a real network and the shared views, with two procedures that have the
 * signature of NX_COMMAND and NX_PING. They answer by hand-written rules and post nothing. No RPG program takes part, and nothing
 * that is tested here is evidence for an IBM i: NATIVE VERIFICATION PENDING.
 */
final class PostgresStandIn {

    /** Folded to lower case by PostgreSQL. */
    static final String SCHEMA = "NXSTANDIN";

    private PostgresStandIn() {
    }

    /** NX_COMMAND returns what it received. A few operations make it misbehave. */
    static void install(JdbcClient jdbc) {
        jdbc.sql("create schema nxstandin").update();
        jdbc.sql("""
                create procedure nxstandin.nx_command(
                    in p_operation varchar, in p_channel varchar, in p_user_id varchar, in p_request_key varchar,
                    in p_correlation varchar, in p_language varchar, in p_payload text, out p_result text, out p_http_status integer)
                language plpgsql as $$
                begin
                    if p_operation = 'BATCH_RUN' then
                        perform pg_sleep(20);
                    elsif p_operation = 'REVERSAL' then
                        perform pg_terminate_backend(pg_backend_pid());
                        perform pg_sleep(20);
                    elsif p_operation = 'RECONCILE' then
                        raise exception 'the program ended abnormally' using errcode = '38501';
                    end if;
                    p_http_status := 200;
                    p_result := json_build_object('status', 'POSTED', 'operation', p_operation, 'requestKey', p_request_key,
                        'reference', 'NX1000042', 'approvalId', null, 'businessDate', '2026-01-30', 'executionMode', 'NATIVE',
                        'replayed', false, 'correlationId', p_correlation, 'attempts', 1, 'error', null,
                        'result', json_build_object('channel', p_channel, 'user', p_user_id, 'language', p_language,
                            'payload', p_payload::json));
                end $$
                """).update();
        jdbc.sql("""
                create procedure nxstandin.nx_ping(
                    out p_build_id varchar, out p_system_level varchar, out p_business_date date, out p_day_state varchar)
                language plpgsql as $$
                begin
                    select 'stand-in', '7.5', business_date, day_state into p_build_id, p_system_level, p_business_date, p_day_state
                    from nexus.v_business_day;
                end $$
                """).update();
    }

    static void remove(JdbcClient jdbc) {
        jdbc.sql("drop schema nxstandin cascade").update();
    }

    static DataSource dataSource(PostgreSQLContainer container) {
        PGSimpleDataSource driver = new PGSimpleDataSource();
        driver.setUrl(container.getJdbcUrl());
        driver.setUser(container.getUsername());
        driver.setPassword(container.getPassword());
        driver.setCurrentSchema("nexus");
        driver.setEscapeSyntaxCallMode("call");
        return wrap(DataSource.class, driver, Map.of("getConnection", PostgresStandIn::connection));
    }

    private static Object connection(Object connection) {
        return wrap(Connection.class, (Connection) connection, Map.of("prepareCall",
                statement -> wrap(CallableStatement.class, (CallableStatement) statement, Map.of())));
    }

    /** PostgreSQL has no CLOB. Its driver uses the type for large objects, so the stand-in declares text instead. */
    private static <T> T wrap(Class<T> type, T target, Map<String, UnaryOperator<Object>> results) {
        return type.cast(Proxy.newProxyInstance(PostgresStandIn.class.getClassLoader(), new Class<?>[] {type}, (self, method, given) -> {
            Object[] arguments = given;
            if (type == CallableStatement.class && given != null && given.length == 2 && Integer.valueOf(Types.CLOB).equals(given[1])) {
                arguments = new Object[] {given[0], Types.VARCHAR};
            }
            try {
                return results.getOrDefault(method.getName(), UnaryOperator.identity()).apply(method.invoke(target, arguments));
            } catch (InvocationTargetException failure) {
                throw failure.getCause();
            }
        }));
    }
}
