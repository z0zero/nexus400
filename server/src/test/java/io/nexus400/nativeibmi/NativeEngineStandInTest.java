package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;

import com.ibm.as400.access.AS400SecurityException;
import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.EngineInfo;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.platform.NativeStatus;
import io.nexus400.core.platform.NativeStatus.State;
import java.net.SocketTimeoutException;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mockito;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** The engine against a stand-in for JDBC. No IBM i takes part: NATIVE VERIFICATION PENDING. */
@ExtendWith(OutputCaptureExtension.class)
class NativeEngineStandInTest {

    private static final ServiceState WORKING = new ServiceState(State.AVAILABLE, null, "build-1", "7.5", "V7R5M0",
            LocalDate.of(2026, 1, 30), "OPEN", null);

    private final JdbcStandIn jdbc = new JdbcStandIn();
    private final HealthProbe probe = Mockito.mock(HealthProbe.class);
    private final NativeService service = new NativeService(probe, JdbcStandIn.properties());
    private final NativeEngine engine = new NativeEngine(new CommandProcedure(jdbc.connections(), JdbcStandIn.properties()),
            new EnvelopeReader(CatalogLoader.load()), service);

    @Test
    void theAnswerOfTheProgramIsPassedOnAndTheLogNamesItsJob(CapturedOutput log) {
        jdbc.outputs.putAll(Map.of(8, Envelopes.posted(), 9, 200));

        CommandResult result = engine.execute(Envelopes.transfer());

        assertThat(result.status()).isEqualTo(CommandStatus.POSTED);
        assertThat(log).contains("NX_COMMAND TRANSFER_INTERNAL correlation corr-1 was answered by job " + JdbcStandIn.JOB);
        assertThat(log).as("no payload").doesNotContain("500000");
    }

    @Test
    void aLostAnswerIsReportedAsUnknownAndTheCommandIsNotRepeated(CapturedOutput log) {
        jdbc.outputs.putAll(Map.of(8, Envelopes.posted(), 9, 200));
        SQLException lost = new SQLException("Communication link failure. (ibmi.invalid)", "08S01", -99999);
        lost.initCause(new SocketTimeoutException("Read timed out"));
        jdbc.onExecute = lost;

        CommandResult result = engine.execute(Envelopes.transfer());

        assertThat(jdbc.executions).isEqualTo(1);
        assertThat(result.status()).isEqualTo(CommandStatus.FAILED);
        assertThat(result.error().code()).isEqualTo(ErrorCode.NATIVE_UNAVAILABLE);
        assertThat(result.error().detail()).startsWith(NativeEngine.OUTCOME_UNKNOWN).endsWith("The IBM i did not answer in time.");
        assertThat(result.requestKey()).as("the client looks the outcome up with it").isEqualTo(Envelopes.KEY);
        assertThat(result.executionMode()).isEqualTo(ExecutionMode.NATIVE);
        assertThat(result.reference()).isNull();
        assertThat(log).contains("in job " + JdbcStandIn.JOB + " failed with unknown outcome").contains("SQLSTATE=08S01")
                .doesNotContain("ibmi.invalid").doesNotContain("500000");
    }

    @Test
    void anAnswerThatCannotBeReadIsAnUnknownOutcome() {
        jdbc.outputs.putAll(Map.of(8, "{\"status\":", 9, 200));
        CommandResult result = engine.execute(Envelopes.transfer());
        assertThat(result.error().code()).as("INTERNAL_ERROR would promise that nothing was committed")
                .isEqualTo(ErrorCode.NATIVE_UNAVAILABLE);
        assertThat(result.error().detail()).startsWith(NativeEngine.OUTCOME_UNKNOWN);
        assertThat(jdbc.executions).isEqualTo(1);
    }

    @Test
    void aCommandThatWasNotSentSaysSo() {
        jdbc.onConnect = JdbcStandIn.refusedSignOn(AS400SecurityException.PASSWORD_EXPIRED);

        CommandResult result = engine.execute(Envelopes.transfer());

        assertThat(jdbc.executions).isZero();
        assertThat(result.error().code()).isEqualTo(ErrorCode.NATIVE_UNAVAILABLE);
        assertThat(result.error().detail()).isEqualTo(
                NativeEngine.NOT_SENT + "The IBM i refused the sign-on: the password has expired.");
    }

    @Test
    void anOperationTheProgramLacksIsRememberedUntilAnotherBuildAnswers() {
        Mockito.when(probe.run()).thenReturn(WORKING);
        assertThat(engine.info().operations()).containsExactlyInAnyOrder(Operation.values());

        jdbc.outputs.putAll(Map.of(8, Envelopes.refused(Operation.BATCH_RUN, "FAILED", "NXB9002", "NATIVE_OPERATION_UNSUPPORTED"), 9, 501));
        CommandResult result = engine.execute(Envelopes.request(Operation.BATCH_RUN));

        assertThat(result.error().code()).isEqualTo(ErrorCode.NATIVE_OPERATION_UNSUPPORTED);
        assertThat(engine.info().operations()).hasSize(Operation.values().length - 1).doesNotContain(Operation.BATCH_RUN);
        NativeStatus status = new NativePlatform(service).nativeStatus();
        assertThat(status.state()).isEqualTo(State.INCOMPLETE);
        assertThat(status.missingOperations()).isEqualTo(List.of(Operation.BATCH_RUN));
    }

    @Test
    void anEngineThatCannotBeUsedOffersNothing() {
        Mockito.when(probe.run()).thenReturn(ServiceState.unusable(State.UNREACHABLE, "away", null));
        EngineInfo info = engine.info();
        assertThat(info.available()).isFalse();
        assertThat(info.detail()).isEqualTo("away");
        assertThat(info.version()).isEqualTo("unknown");
        assertThat(info.operations()).isEmpty();
    }
}
