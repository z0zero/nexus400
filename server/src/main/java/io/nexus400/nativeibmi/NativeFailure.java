package io.nexus400.nativeibmi;

import com.ibm.as400.access.AS400SecurityException;
import com.ibm.as400.access.ServerStartupException;
import java.net.NoRouteToHostException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.security.cert.CertificateException;
import java.sql.SQLException;
import java.sql.SQLTransientConnectionException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.SSLException;

/**
 * Why the IBM i did not do what was asked.
 *
 * @param reason a fixed sentence for clients and for health; it names no host, no user and no data
 * @param reached whether the IBM i answered, so that the fault is in its installation and not on the way to it
 * @param identifiers what an operator can search for in the log. The message text is left out, because it can hold values.
 */
record NativeFailure(String reason, boolean reached, String identifiers) {

    private static final int DEPTH = 10;

    /** JTOpen starts the text of a server message with its identifier, for example {@code [SQL0204] ...}. */
    private static final Pattern MESSAGE_ID = Pattern.compile("^\\[([A-Z]{3}[0-9A-F]{4})]");

    static NativeFailure of(Throwable failure) {
        List<Throwable> causes = causes(failure);
        String identifiers = identifiers(causes);
        Optional<NotConfiguredException> notConfigured = find(causes, NotConfiguredException.class);
        if (notConfigured.isPresent()) {
            return new NativeFailure(notConfigured.get().getMessage(), false, identifiers);
        }
        Optional<AS400SecurityException> refusedSignOn = find(causes, AS400SecurityException.class);
        if (refusedSignOn.isPresent()) {
            return new NativeFailure(signOnReason(refusedSignOn.get().getReturnCode()), true, identifiers);
        }
        return networkReason(causes).map(reason -> new NativeFailure(reason, false, identifiers))
                .orElseGet(() -> databaseFailure(causes, identifiers));
    }

    private static String signOnReason(int returnCode) {
        return switch (returnCode) {
            case AS400SecurityException.PASSWORD_INCORRECT, AS400SecurityException.PASSWORD_INCORRECT_USERID_DISABLE,
                    AS400SecurityException.USERID_UNKNOWN -> "The IBM i refused the sign-on: user profile or password is wrong.";
            case AS400SecurityException.PASSWORD_EXPIRED -> "The IBM i refused the sign-on: the password has expired.";
            case AS400SecurityException.USERID_DISABLE -> "The IBM i refused the sign-on: the user profile is disabled.";
            default -> "The IBM i refused the sign-on (return code " + returnCode + ").";
        };
    }

    private static Optional<String> networkReason(List<Throwable> causes) {
        if (find(causes, UnknownHostException.class).isPresent()) {
            return Optional.of("The host name of the IBM i cannot be resolved.");
        }
        if (find(causes, CertificateException.class).isPresent()) {
            return Optional.of("The certificate of the IBM i is not trusted.");
        }
        if (find(causes, SSLException.class).isPresent()) {
            return Optional.of("No TLS connection to the IBM i could be agreed.");
        }
        if (find(causes, SocketTimeoutException.class).isPresent()) {
            return Optional.of("The IBM i did not answer in time.");
        }
        if (find(causes, NoRouteToHostException.class).isPresent() || find(causes, ServerStartupException.class).isPresent()) {
            return Optional.of("The host servers of the IBM i cannot be reached.");
        }
        return find(causes, SocketException.class).map(refused -> "The IBM i refused or dropped the connection.");
    }

    private static NativeFailure databaseFailure(List<Throwable> causes, String identifiers) {
        // The pool wraps the last failure. When it wraps none, connections exist but none came back in time.
        SQLException failure = find(causes, SQLException.class).orElse(null);
        if (failure instanceof SQLTransientConnectionException && failure.getSQLState() == null) {
            return new NativeFailure("All connections to the IBM i are in use.", false, identifiers);
        }
        String state = failure == null || failure.getSQLState() == null ? "" : failure.getSQLState();
        return switch (state) {
            case "42704", "42884" -> new NativeFailure("A procedure or view of Nexus400 is missing on the IBM i.", true, identifiers);
            case "42703" -> new NativeFailure("The views on the IBM i belong to another version of Nexus400.", true, identifiers);
            case "42501" -> new NativeFailure("The user profile is not authorised to an object of Nexus400.", true, identifiers);
            case "57014", "HY008" -> new NativeFailure("The IBM i cancelled the statement.", true, identifiers);
            case "57033" -> new NativeFailure("The IBM i could not get a lock in time.", true, identifiers);
            case "" -> new NativeFailure("The answer of the IBM i could not be processed.", true, identifiers);
            default -> state.startsWith("08")
                    ? new NativeFailure("The connection to the IBM i was lost.", false, identifiers)
                    : new NativeFailure("The IBM i reported an error (SQLSTATE " + state + ").", true, identifiers);
        };
    }

    private static String identifiers(List<Throwable> causes) {
        List<String> found = new ArrayList<>();
        for (Throwable cause : causes) {
            StringBuilder text = new StringBuilder(cause.getClass().getSimpleName());
            if (cause instanceof SQLException sql) {
                text.append(" SQLSTATE=").append(sql.getSQLState()).append(" SQLCODE=").append(sql.getErrorCode());
                Matcher message = MESSAGE_ID.matcher(String.valueOf(sql.getMessage()));
                if (message.find()) {
                    text.append(" message=").append(message.group(1));
                }
            } else if (cause instanceof AS400SecurityException security) {
                text.append(" returnCode=").append(security.getReturnCode());
            }
            found.add(text.toString());
        }
        return String.join(" < ", found);
    }

    private static List<Throwable> causes(Throwable failure) {
        List<Throwable> causes = new ArrayList<>();
        for (Throwable cause = failure; cause != null && causes.size() < DEPTH; cause = cause.getCause()) {
            causes.add(cause);
        }
        return causes;
    }

    private static <T extends Throwable> Optional<T> find(List<Throwable> causes, Class<T> type) {
        return causes.stream().filter(type::isInstance).map(type::cast).findFirst();
    }
}
