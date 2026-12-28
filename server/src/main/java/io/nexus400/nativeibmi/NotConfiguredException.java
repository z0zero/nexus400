package io.nexus400.nativeibmi;

import java.sql.SQLException;
import java.util.List;

/** Thrown in place of a connection while the server does not know which IBM i to use. */
final class NotConfiguredException extends SQLException {

    private static final long serialVersionUID = 1L;

    NotConfiguredException(List<String> missingVariables) {
        super("No IBM i connection is configured. Not set: " + String.join(", ", missingVariables) + ".");
    }
}
