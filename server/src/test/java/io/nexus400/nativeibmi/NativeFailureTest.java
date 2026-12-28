package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;

import com.ibm.as400.access.AS400SecurityException;
import java.io.IOException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.security.cert.CertPathValidatorException;
import java.security.cert.CertificateException;
import java.sql.SQLException;
import java.sql.SQLTransientConnectionException;
import java.util.List;
import java.util.stream.Stream;
import javax.net.ssl.SSLHandshakeException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** Exceptions built the way JTOpen 21.0.7 and the pool build them, according to their sources. None was seen on an IBM i. */
class NativeFailureTest {

    static Stream<Arguments> reasons() {
        SSLHandshakeException untrusted = new SSLHandshakeException("PKIX path building failed");
        untrusted.initCause(new CertificateException("unknown authority", new CertPathValidatorException()));
        return Stream.of(
                Arguments.of(new NotConfiguredException(List.of("NEXUS_NATIVE_HOST")), false,
                        "No IBM i connection is configured. Not set: NEXUS_NATIVE_HOST."),
                Arguments.of(unable(new UnknownHostException("ibmi.invalid")), false,
                        "The host name of the IBM i cannot be resolved."),
                Arguments.of(unable(new ConnectException("Connection refused")), false,
                        "The IBM i refused or dropped the connection."),
                Arguments.of(unable(new SocketTimeoutException("connect timed out")), false, "The IBM i did not answer in time."),
                Arguments.of(unable(untrusted), false, "The certificate of the IBM i is not trusted."),
                Arguments.of(unable(new SSLHandshakeException("no cipher suites in common")), false,
                        "No TLS connection to the IBM i could be agreed."),
                Arguments.of(JdbcStandIn.refusedSignOn(AS400SecurityException.PASSWORD_INCORRECT), true,
                        "The IBM i refused the sign-on: user profile or password is wrong."),
                Arguments.of(JdbcStandIn.refusedSignOn(AS400SecurityException.USERID_UNKNOWN), true,
                        "The IBM i refused the sign-on: user profile or password is wrong."),
                Arguments.of(JdbcStandIn.refusedSignOn(AS400SecurityException.USERID_DISABLE), true,
                        "The IBM i refused the sign-on: the user profile is disabled."),
                Arguments.of(JdbcStandIn.refusedSignOn(AS400SecurityException.EXIT_PROGRAM_DENIED_REQUEST), true,
                        "The IBM i refused the sign-on (return code 35)."),
                Arguments.of(new SQLException("[SQL0204] NX_PING in NXDATA type *N not found.", "42704", -204), true,
                        "A procedure or view of Nexus400 is missing on the IBM i."),
                Arguments.of(new SQLException("[SQL0440] Routine NX_COMMAND not found.", "42884", -440), true,
                        "A procedure or view of Nexus400 is missing on the IBM i."),
                Arguments.of(new SQLException("[SQL0206] Column REACTON not found.", "42703", -206), true,
                        "The views on the IBM i belong to another version of Nexus400."),
                Arguments.of(new SQLException("[SQL0551] Not authorized to object NX_COMMAND.", "42501", -551), true,
                        "The user profile is not authorised to an object of Nexus400."),
                Arguments.of(new SQLException("[SQL0913] Row or object in use.", "57033", -913), true,
                        "The IBM i could not get a lock in time."),
                Arguments.of(new SQLException("[SQL0952] Processing of the SQL statement ended.", "57014", -952), true,
                        "The IBM i cancelled the statement."),
                Arguments.of(new SQLException("Communication link failure.", "08S01"), false, "The connection to the IBM i was lost."),
                Arguments.of(new SQLException("[SQL0901] SQL system error.", "58004", -901), true,
                        "The IBM i reported an error (SQLSTATE 58004)."),
                Arguments.of(new IllegalStateException("defect"), true, "The answer of the IBM i could not be processed."));
    }

    private static SQLException unable(IOException cause) {
        return new SQLException("The application requester cannot establish the connection. (ibmi.invalid)", "08001", -99999, cause);
    }

    @ParameterizedTest(name = "{2}")
    @MethodSource("reasons")
    void everyFailureHasAReasonAnOperatorCanActOn(Throwable failure, boolean reached, String reason) {
        NativeFailure described = NativeFailure.of(failure);
        assertThat(described.reason()).isEqualTo(reason);
        assertThat(described.reached()).isEqualTo(reached);
    }

    @Test
    void theReasonBehindATimeoutOfThePoolIsFound() {
        SQLException unknownHost = unable(new UnknownHostException("ibmi.invalid"));
        SQLException timeout = new SQLTransientConnectionException("nexus-native - Connection is not available", "08001", unknownHost);
        assertThat(NativeFailure.of(timeout).reason()).isEqualTo("The host name of the IBM i cannot be resolved.");
    }

    @Test
    void aBusyPoolIsNotReportedAsALostConnection() {
        SQLException timeout = new SQLTransientConnectionException("nexus-native - Connection is not available", (String) null);
        assertThat(NativeFailure.of(timeout).reason()).isEqualTo("All connections to the IBM i are in use.");
    }

    @Test
    void theLogGetsIdentifiersAndNoMessageText() {
        SQLException failure = new SQLException("[SQL0803] Duplicate key value 001400000001 specified.", "23505", -803);
        assertThat(NativeFailure.of(failure).identifiers()).isEqualTo("SQLException SQLSTATE=23505 SQLCODE=-803 message=SQL0803");
        assertThat(NativeFailure.of(unable(new UnknownHostException("ibmi.invalid"))).identifiers())
                .isEqualTo("SQLException SQLSTATE=08001 SQLCODE=-99999 < UnknownHostException");
    }
}
