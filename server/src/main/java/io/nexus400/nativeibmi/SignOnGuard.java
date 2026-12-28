package io.nexus400.nativeibmi;

import com.ibm.as400.access.AS400SecurityException;
import java.sql.Connection;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.datasource.DelegatingDataSource;

/**
 * Uses a wrong password only once. The pool keeps trying to connect, and the IBM i disables a profile after a few refused sign-ons
 * (system value QMAXSIGN), which would also stop everybody else who works with that profile.
 */
final class SignOnGuard extends DelegatingDataSource {

    private static final Logger LOG = LoggerFactory.getLogger(SignOnGuard.class);

    private volatile SQLException refusal;

    SignOnGuard(DataSource driver) {
        super(driver);
    }

    @Override
    public Connection getConnection() throws SQLException {
        if (refusal != null) {
            throw new SQLException("The password was refused before and is not tried again", refusal.getSQLState(), refusal);
        }
        try {
            return super.getConnection();
        } catch (SQLException failure) {
            if (failure.getCause() instanceof AS400SecurityException security && wrongPassword(security.getReturnCode())) {
                refusal = failure;
                LOG.error("The IBM i refused the password. It is not tried again until the server is restarted.");
            }
            throw failure;
        }
    }

    private static boolean wrongPassword(int returnCode) {
        return returnCode == AS400SecurityException.PASSWORD_INCORRECT
                || returnCode == AS400SecurityException.PASSWORD_INCORRECT_USERID_DISABLE;
    }
}
