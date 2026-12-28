package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;

import com.ibm.as400.access.AS400SecurityException;
import io.nexus400.core.platform.NativeStatus.State;
import java.io.IOException;
import java.net.UnknownHostException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Date;
import java.sql.SQLException;
import java.sql.Types;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The round trip of the health check against a stand-in for JDBC. No IBM i takes part: NATIVE VERIFICATION PENDING. */
class HealthProbeStandInTest {

    private static final LocalDate DAY = LocalDate.of(2026, 1, 30);
    private static final int VIEWS = 30;

    private final JdbcStandIn jdbc = new JdbcStandIn();
    private final HealthProbe probe = new HealthProbe(jdbc.connections(), JdbcStandIn.properties());

    @BeforeEach
    void anInstallationThatWorks() {
        jdbc.outputs.putAll(Map.of(1, "build-1", 2, "7.5", 3, Date.valueOf(DAY), 4, "OPEN"));
    }

    @Test
    void oneCallShowsBuildLevelAndBusinessDay() {
        ServiceState state = probe.run();

        assertThat(jdbc.statements).containsExactly("{call NXDATA.NX_PING(?, ?, ?, ?)}");
        assertThat(jdbc.outputTypes).containsExactlyInAnyOrderEntriesOf(
                Map.of(1, Types.VARCHAR, 2, Types.VARCHAR, 3, Types.DATE, 4, Types.VARCHAR));
        assertThat(jdbc.networkTimeoutMillis).as("health does not wait as long as a command").isEqualTo(10_000);
        assertThat(state).isEqualTo(new ServiceState(State.AVAILABLE, null, "build-1", "7.5", "V7R5M0", DAY, "OPEN", state.checkedAt()));
        assertThat(state.checkedAt()).isNotNull();
        assertThat(jdbc.closedConnections).isEqualTo(1);
    }

    @Test
    void theViewsAreComparedOncePerBuild() {
        probe.run();
        int compared = jdbc.queries.size();
        assertThat(compared).isEqualTo(VIEWS);
        assertThat(jdbc.queries).allMatch(query -> query.matches("select [a-z0-9_, ]+ from V_[A-Z_]+ where 1 = 0"));
        probe.run();
        assertThat(jdbc.queries).hasSize(compared);

        jdbc.outputs.put(1, "build-2");
        probe.run();
        assertThat(jdbc.queries).hasSize(2 * compared);
    }

    @Test
    void aViewOfAnotherVersionMakesTheInstallationIncompleteUntilItIsRepaired() {
        jdbc.refusedQueries.put("V_AUDIT_SEAL", new SQLException("[SQL0206] Column not found.", "42703", -206));
        ServiceState state = probe.run();
        assertThat(state.state()).isEqualTo(State.INCOMPLETE);
        assertThat(state.problem()).isEqualTo("View V_AUDIT_SEAL is missing or belongs to another version of Nexus400.");
        assertThat(state.buildId()).as("the operator sees which build it is").isEqualTo("build-1");

        jdbc.refusedQueries.clear();
        assertThat(probe.run().state()).isEqualTo(State.AVAILABLE);
    }

    @Test
    void aConnectionLostWhileComparingIsNotAMissingView() {
        jdbc.refusedQueries.put("V_AUDIT_SEAL", new SQLException("Communication link failure.", "08S01"));
        ServiceState state = probe.run();
        assertThat(state.state()).isEqualTo(State.UNREACHABLE);
        assertThat(state.problem()).isEqualTo("The connection to the IBM i was lost.");
    }

    @Test
    void valuesTheProgramCouldNotReadAreNamed() {
        jdbc.outputs.remove(1);
        assertThat(probe.run().problem()).isEqualTo("The installation on the IBM i has no build identifier.");
        jdbc.outputs.put(1, "build-1");
        jdbc.outputs.remove(3);
        ServiceState noDay = probe.run();
        assertThat(noDay.problem()).isEqualTo("The business day on the IBM i cannot be read.");
        assertThat(noDay.state()).isEqualTo(State.INCOMPLETE);
    }

    @Test
    void whatIsMissingDecidesTheState() {
        jdbc.onConnect = new NotConfiguredException(List.of("NEXUS_NATIVE_HOST"));
        assertThat(probe.run().state()).isEqualTo(State.NOT_CONFIGURED);

        jdbc.onConnect = new SQLException("no", "08001", new UnknownHostException("ibmi.invalid"));
        assertThat(probe.run().state()).isEqualTo(State.UNREACHABLE);

        jdbc.onConnect = JdbcStandIn.refusedSignOn(AS400SecurityException.USERID_DISABLE);
        assertThat(probe.run()).satisfies(state -> {
            assertThat(state.state()).isEqualTo(State.INCOMPLETE);
            assertThat(state.problem()).isEqualTo("The IBM i refused the sign-on: the user profile is disabled.");
        });

        jdbc.onConnect = null;
        jdbc.onExecute = new SQLException("[SQL0204] NX_PING in NXDATA type *N not found.", "42704", -204);
        assertThat(probe.run()).satisfies(state -> {
            assertThat(state.state()).isEqualTo(State.INCOMPLETE);
            assertThat(state.problem()).isEqualTo("A procedure or view of Nexus400 is missing on the IBM i.");
        });
    }

    /** The source of the procedure is the interface. The test needs the native tree beside this module. */
    @Test
    void theSourceOfTheProcedureDeclaresTheSameParameters() throws IOException {
        Path source = Path.of("../native/ibmi/qsqlsrc/nx_ping.sqlprc");
        Assumptions.assumeTrue(Files.exists(source), "The native sources are not part of this checkout");
        assertThat(Files.readString(source).replaceAll("\\s+", " ")).contains("procedure NX_PING ( out p_build_id varchar(40), "
                + "out p_system_level varchar(10), out p_business_date date, out p_day_state varchar(7) )");
    }
}
