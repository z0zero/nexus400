package io.nexus400.nativeibmi;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * How the server reaches the IBM i. The environment variables are listed in server/docs/native-mode.md.
 *
 * @param passwordFile file that holds only the password; use either this or the password
 * @param schema schema with the read views and the two procedures
 * @param secure TLS for sign-on and database traffic
 * @param connectTimeout longest wait for a connection, whether it is opened or another request returns it
 * @param queryTimeout longest silence of the IBM i during a query
 * @param commandTimeout longest silence during a command; after it the outcome of the command is unknown
 * @param batchTimeout the same for BATCH_RUN, which answers only when all its steps are done
 * @param healthInterval how long the answer of a health probe is used
 * @param reset program call that loads the synthetic data again; only a sandbox has it
 */
@ConfigurationProperties("nexus.native")
record NativeProperties(
        String host,
        String user,
        String password,
        String passwordFile,
        @DefaultValue("NXDATA") String schema,
        @DefaultValue("true") boolean secure,
        @DefaultValue("10s") Duration connectTimeout,
        @DefaultValue("30s") Duration queryTimeout,
        @DefaultValue("60s") Duration commandTimeout,
        @DefaultValue("30m") Duration batchTimeout,
        @DefaultValue("20") int maximumPoolSize,
        @DefaultValue("5s") Duration healthInterval,
        @DefaultValue Reset reset) {

    private static final Pattern OBJECT_NAME = Pattern.compile("[A-Z][A-Z0-9_]{0,9}");

    /**
     * @param enabled has to be set on purpose, because a reset deletes everything in the schema
     * @param user profile that may run NXRESET and change NXFAULT; the profile of the server may not
     * @param sourceRoot directory of the native sources in the IFS, as NXRESET expects it
     * @param programLibrary library of NXRESET and of the data area NXFAULT
     */
    record Reset(@DefaultValue("false") boolean enabled, String user, String password, String passwordFile, String sourceRoot,
            @DefaultValue("NEXUS400") String programLibrary) {

        /** The longest path parameter NXRESET takes. */
        private static final int PATH_LENGTH = 200;

        Reset {
            requireObjectName("nexus.native.reset.program-library", programLibrary);
            if (enabled && (isBlank(user) || isBlank(password) && isBlank(passwordFile))) {
                throw new IllegalArgumentException("nexus.native.reset needs a user and either a password or a password file");
            }
            if (enabled && (isBlank(sourceRoot) || sourceRoot.length() > PATH_LENGTH)) {
                throw new IllegalArgumentException("nexus.native.reset.source-root must be a path of at most 200 characters");
            }
        }

        SignOn signOn() {
            return SignOn.of(user, password, passwordFile);
        }

        @Override
        public String toString() {
            return "Reset[enabled=" + enabled + ", programLibrary=" + programLibrary + "]";
        }
    }

    NativeProperties {
        requireObjectName("nexus.native.schema", schema);
    }

    /** The name becomes part of a statement, so only a plain object name passes. */
    private static void requireObjectName(String property, String name) {
        if (!OBJECT_NAME.matcher(name).matches()) {
            throw new IllegalArgumentException(property + " must be an object name of at most 10 capitals, digits and underscores");
        }
    }

    /** The environment variables without which no connection is possible, or an empty list. */
    List<String> missing() {
        List<String> missing = new ArrayList<>();
        if (isBlank(host)) {
            missing.add("NEXUS_NATIVE_HOST");
        }
        if (isBlank(user)) {
            missing.add("NEXUS_NATIVE_USER");
        }
        if (isBlank(password) && isBlank(passwordFile)) {
            missing.add("NEXUS_NATIVE_PASSWORD or NEXUS_NATIVE_PASSWORD_FILE");
        }
        return missing;
    }

    SignOn signOn() {
        return SignOn.of(user, password, passwordFile);
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    /** Leaves out host, users and passwords. */
    @Override
    public String toString() {
        return "NativeProperties[schema=" + schema + ", secure=" + secure + ", reset=" + reset + "]";
    }
}
