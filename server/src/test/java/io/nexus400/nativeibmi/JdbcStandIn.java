package io.nexus400.nativeibmi;

import com.ibm.as400.access.AS400JDBCConnection;
import com.ibm.as400.access.AS400SecurityException;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import javax.sql.DataSource;
import org.mockito.Mockito;
import org.springframework.util.ReflectionUtils;

/**
 * A scripted JDBC boundary. It shows what the adapter sends and how it reads an answer. It is no IBM i, and nothing that is tested
 * with it is evidence for one: NATIVE VERIFICATION PENDING.
 */
final class JdbcStandIn {

    static final String JOB = "123456/QUSER/QZDASSINIT";
    private static final String JOB_IDENTIFIER = "QZDASSINITQUSER     123456";

    SQLException onConnect;
    SQLException onPrepare;
    SQLException onExecute;
    RuntimeException onRead;
    SQLException onClose;

    /** Values of the output parameters by index. */
    final Map<Integer, Object> outputs = new HashMap<>();
    final Map<Integer, Object> inputs = new TreeMap<>();
    final Map<Integer, Integer> nullTypes = new TreeMap<>();
    final Map<Integer, Integer> outputTypes = new TreeMap<>();
    final List<String> statements = new ArrayList<>();
    final List<String> queries = new ArrayList<>();
    /** Answers the query that contains the key with an error. */
    final Map<String, SQLException> refusedQueries = new HashMap<>();
    int executions;
    int closedConnections;
    int networkTimeoutMillis;
    private Object lastRead;

    NativeConnections connections() {
        return new NativeConnections(proxy(DataSource.class, (self, method, arguments) -> {
            if (onConnect != null) {
                throw onConnect;
            }
            return connection();
        }));
    }

    static NativeProperties properties() {
        return new NativeProperties("ibmi.invalid", "NXRUN", "not-a-real-password", null, "NXDATA", true, Duration.ofSeconds(10),
                Duration.ofSeconds(30), Duration.ofSeconds(60), Duration.ofMinutes(30), 4, Duration.ofSeconds(5),
                new NativeProperties.Reset(false, null, null, null, null, "NEXUS400"));
    }

    /** A refused sign-on as JTOpen reports it. The constructors of the cause are not public. */
    static SQLException refusedSignOn(int returnCode) {
        AS400SecurityException cause = Mockito.mock(AS400SecurityException.class);
        Mockito.when(cause.getReturnCode()).thenReturn(returnCode);
        return new SQLException("The application server rejected the connection. (Signon was canceled. NXRUN)", "08004", -99999, cause);
    }

    private Connection connection() {
        AS400JDBCConnection driver = Mockito.mock(AS400JDBCConnection.class);
        Mockito.when(driver.getServerJobIdentifier()).thenReturn(JOB_IDENTIFIER);
        return proxy(Connection.class, (self, method, arguments) -> switch (method.getName()) {
            case "isWrapperFor" -> arguments[0] == AS400JDBCConnection.class;
            case "unwrap" -> driver;
            case "setNetworkTimeout" -> {
                networkTimeoutMillis = (int) arguments[1];
                yield null;
            }
            case "prepareCall" -> {
                if (onPrepare != null) {
                    throw onPrepare;
                }
                statements.add((String) arguments[0]);
                yield statement();
            }
            case "createStatement" -> proxy(Statement.class, (query, call, sql) -> switch (call.getName()) {
                case "executeQuery" -> emptyResult((String) sql[0]);
                case "close" -> null;
                default -> throw new UnsupportedOperationException(call.getName());
            });
            case "getMetaData" -> proxy(DatabaseMetaData.class, (metadata, question, none) -> "07.05.0000 V7R5m0");
            case "close" -> {
                closedConnections++;
                if (onClose != null) {
                    throw onClose;
                }
                yield null;
            }
            default -> throw new UnsupportedOperationException(method.getName());
        });
    }

    private ResultSet emptyResult(String sql) throws SQLException {
        queries.add(sql);
        for (Map.Entry<String, SQLException> refusal : refusedQueries.entrySet()) {
            if (sql.contains(refusal.getKey())) {
                throw refusal.getValue();
            }
        }
        return proxy(ResultSet.class, (result, method, none) -> {
            if (method.getName().equals("close")) {
                return null;
            }
            throw new UnsupportedOperationException(method.getName());
        });
    }

    private CallableStatement statement() {
        return proxy(CallableStatement.class, (self, method, arguments) -> switch (method.getName()) {
            case "setString" -> inputs.put((int) arguments[0], arguments[1]);
            case "setNull" -> nullTypes.put((int) arguments[0], (int) arguments[1]);
            case "registerOutParameter" -> outputTypes.put((int) arguments[0], (int) arguments[1]);
            case "execute" -> {
                executions++;
                if (onExecute != null) {
                    throw onExecute;
                }
                yield false;
            }
            case "getString", "getObject" -> read(arguments);
            case "getInt" -> read(arguments) instanceof Integer number ? number : 0;
            case "wasNull" -> lastRead == null;
            case "close" -> null;
            default -> throw new UnsupportedOperationException(method.getName());
        });
    }

    private Object read(Object[] arguments) {
        if (onRead != null) {
            throw onRead;
        }
        lastRead = outputs.get((int) arguments[0]);
        return lastRead;
    }

    private static <T> T proxy(Class<T> type, InvocationHandler handler) {
        return type.cast(Proxy.newProxyInstance(JdbcStandIn.class.getClassLoader(), new Class<?>[] {type}, (self, method, arguments) -> {
            if (ReflectionUtils.isObjectMethod(method)) {
                return method.invoke(handler, arguments);
            }
            Object value = handler.invoke(self, method, arguments);
            // Setters of the JDBC interfaces return nothing.
            return method.getReturnType() == void.class ? null : value;
        }));
    }
}
