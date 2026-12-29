package io.nexus400.support;

import com.github.dockerjava.api.command.InspectContainerResponse;
import io.nexus400.reference.schema.Migration;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.boot.jdbc.autoconfigure.JdbcConnectionDetails;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

/**
 * PostgreSQL as an installation has it: the roles come from deploy/postgres and the schema from the command "migrate". The server
 * under test signs in with its own login. A test that arranges what the server may not do asks for the owner.
 */
public final class Database extends PostgreSQLContainer {

    public static final String NAME = "nexus400";
    public static final String OWNER = "nexus400";
    public static final String LOGIN = "nexus400_server";

    private final String password = UUID.randomUUID().toString();
    private final String[] profiles;

    /** @param profiles what the migrations are applied with */
    public Database(String... profiles) {
        super("postgres:17-alpine");
        this.profiles = profiles;
        withEnv(Map.of("NEXUS_DB_NAME", NAME, "NEXUS_DB_OWNER", OWNER, "NEXUS_DB_OWNER_PASSWORD", password,
                "NEXUS_DB_USER", LOGIN, "NEXUS_DB_PASSWORD", password));
        withCopyFileToContainer(MountableFile.forHostPath("../deploy/postgres/10-roles.sh", 0755), "/docker-entrypoint-initdb.d/10-roles.sh");
    }

    @Override
    protected void containerIsStarted(InspectContainerResponse container) {
        super.containerIsStarted(container);
        migrate(profiles);
    }

    public void migrate(String... profiles) {
        Migration.run(Stream.concat(Stream.of(Migration.COMMAND, "--spring.datasource.url=" + url(), "--spring.datasource.username=" + OWNER,
                "--spring.datasource.password=" + password), Stream.of(profiles).map(profile -> "--spring.profiles.active=" + profile))
                .toArray(String[]::new));
    }

    private String url() {
        return "jdbc:postgresql://" + getHost() + ":" + getMappedPort(POSTGRESQL_PORT) + "/" + NAME;
    }

    /** What a process of its own needs to sign in as the server does. */
    public Map<String, String> environment() {
        return Map.of("NEXUS_DB_HOST", getHost(), "NEXUS_DB_PORT", getMappedPort(POSTGRESQL_PORT).toString(), "NEXUS_DB_NAME", NAME,
                "NEXUS_DB_USER", LOGIN, "NEXUS_DB_PASSWORD", password);
    }

    /** How the server signs in. Starts the database, because a context asks for this first. */
    public JdbcConnectionDetails login() {
        start();
        return new JdbcConnectionDetails() {
            @Override
            public String getUsername() {
                return LOGIN;
            }

            @Override
            public String getPassword() {
                return password;
            }

            @Override
            public String getJdbcUrl() {
                return url();
            }
        };
    }

    public PGSimpleDataSource server() {
        return signedIn(LOGIN, password);
    }

    public PGSimpleDataSource owner() {
        return signedIn(OWNER, password);
    }

    /** A superuser, who can also stop others from signing in. */
    public PGSimpleDataSource administrator() {
        return signedIn(getUsername(), getPassword());
    }

    /** Past the triggers, for a state that only a crash leaves behind. */
    public JdbcClient withoutTriggers() {
        PGSimpleDataSource source = administrator();
        source.setOptions("-c session_replication_role=replica");
        return JdbcClient.create(source);
    }

    /** Does something while the database does not look like a sandbox, for example as after a restore. */
    public void withoutMark(Runnable work) {
        comment("Production");
        try {
            work.run();
        } finally {
            comment("Nexus400 sandbox");
        }
    }

    private void comment(String text) {
        JdbcClient.create(owner()).sql("comment on database " + NAME + " is '" + text + "'").update();
    }

    private PGSimpleDataSource signedIn(String user, String password) {
        PGSimpleDataSource source = new PGSimpleDataSource();
        source.setUrl(url());
        source.setUser(user);
        source.setPassword(password);
        source.setCurrentSchema("nexus");
        return source;
    }
}
