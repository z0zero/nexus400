package io.nexus400.reference.platform;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;

/** PostgreSQL gave no connection, so nothing was done. The contract has no symbol of its own for this. */
public class DatabaseAwayException extends NxException {

    private static final long serialVersionUID = 1L;

    public DatabaseAwayException(Throwable cause) {
        super(ErrorCode.INTERNAL_ERROR, null, "The database is not reachable.", cause);
    }
}
