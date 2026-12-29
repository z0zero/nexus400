package io.nexus400.nativeibmi;

import com.ibm.as400.access.AS400JDBCConnection;
import java.sql.Connection;
import java.sql.SQLException;

/** The job on the IBM i that serves a connection, in the form its commands expect: number/user/name. */
final class ServerJob {

    static final String UNKNOWN = "unknown";

    private static final int USER_START = 10;
    private static final int NUMBER_START = 20;
    private static final int END = 26;

    private ServerJob() {
    }

    static String of(Connection connection) throws SQLException {
        return connection.isWrapperFor(AS400JDBCConnection.class)
                ? name(connection.unwrap(AS400JDBCConnection.class).getServerJobIdentifier())
                : UNKNOWN;
    }

    /** JTOpen returns ten characters of name, ten of user and six of number. */
    private static String name(String identifier) {
        if (identifier == null || identifier.length() < END) {
            return UNKNOWN;
        }
        return identifier.substring(NUMBER_START, END) + "/" + identifier.substring(USER_START, NUMBER_START).strip() + "/"
                + identifier.substring(0, USER_START).strip();
    }
}
