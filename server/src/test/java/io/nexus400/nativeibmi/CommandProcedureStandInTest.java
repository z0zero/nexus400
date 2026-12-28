package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.Operation;
import io.nexus400.nativeibmi.CommandProcedure.Answer;
import io.nexus400.nativeibmi.CommandProcedure.CallFailedException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.sql.Types;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.node.JsonNodeFactory;

/** The call of NX_COMMAND against a stand-in for JDBC. No IBM i takes part: NATIVE VERIFICATION PENDING. */
class CommandProcedureStandInTest {

    private final JdbcStandIn jdbc = new JdbcStandIn();
    private final CommandProcedure procedure = new CommandProcedure(jdbc.connections(), JdbcStandIn.properties());

    @Test
    void everyParameterHasItsPlaceAndType() throws CallFailedException {
        jdbc.outputs.putAll(Map.of(8, "{}", 9, 200));

        Answer answer = procedure.call(Envelopes.transfer());

        assertThat(jdbc.statements).containsExactly("{call NXDATA.NX_COMMAND(?, ?, ?, ?, ?, ?, ?, ?, ?)}");
        assertThat(jdbc.inputs).containsExactlyInAnyOrderEntriesOf(Map.of(1, "TRANSFER_INTERNAL", 2, "TELLER", 3, "TELLER01",
                4, Envelopes.KEY, 5, "corr-1", 6, "en", 7, "{\"amount\":\"500000.00\"}"));
        assertThat(jdbc.nullTypes).isEmpty();
        assertThat(jdbc.outputTypes).containsExactlyInAnyOrderEntriesOf(Map.of(8, Types.CLOB, 9, Types.INTEGER));
        assertThat(answer).isEqualTo(new Answer("{}", 200, JdbcStandIn.JOB));
        assertThat(jdbc.closedConnections).isEqualTo(1);
    }

    @Test
    void whatIsAbsentArrivesAsNull() throws CallFailedException {
        procedure.call(new CommandRequest(Operation.TILL_OPEN, null, Envelopes.teller(), null, null, null));

        assertThat(jdbc.inputs).containsOnlyKeys(1, 3, 6);
        assertThat(jdbc.nullTypes).containsExactlyInAnyOrderEntriesOf(Map.of(2, Types.VARCHAR, 4, Types.VARCHAR, 5, Types.VARCHAR,
                7, Types.CLOB));
    }

    @Test
    void aKeyThatDoesNotFitIsStillInvalidWhenItArrives() throws CallFailedException {
        procedure.call(new CommandRequest(Operation.TILL_OPEN, Channel.TELLER, Envelopes.teller(), "k".repeat(5000), null, null));

        assertThat((String) jdbc.inputs.get(4)).hasSize(CommandProcedure.REQUEST_KEY_LENGTH);
    }

    @Test
    void aPayloadIsMeasuredInBytes() throws CallFailedException {
        // {"t":"..."} needs eight bytes around the text, and an e with an acute accent needs two.
        int longest = (CommandProcedure.PAYLOAD_BYTES - 8) / 2;
        procedure.call(withText("\u00e9".repeat(longest)));
        assertThat(jdbc.nullTypes).doesNotContainKey(7);

        procedure.call(withText("\u00e9".repeat(longest + 1)));
        assertThat(jdbc.nullTypes).containsEntry(7, Types.CLOB);
    }

    private static CommandRequest withText(String text) {
        return new CommandRequest(Operation.TILL_OPEN, Channel.TELLER, Envelopes.teller(), Envelopes.KEY,
                JsonNodeFactory.instance.objectNode().put("t", text), null);
    }

    @Test
    void aBatchMayTakeLongerThanAnyOtherCommand() throws CallFailedException {
        procedure.call(Envelopes.transfer());
        assertThat(jdbc.networkTimeoutMillis).isEqualTo(60_000);

        procedure.call(Envelopes.request(Operation.BATCH_RUN));
        assertThat(jdbc.networkTimeoutMillis).isEqualTo(1_800_000);
    }

    @Test
    void aProgramThatEndedWithoutAnswerLeavesNulls() throws CallFailedException {
        Answer answer = procedure.call(Envelopes.transfer());
        assertThat(answer.document()).isNull();
        assertThat(answer.httpStatus()).isNull();
    }

    @Test
    void nothingWasSentWhenNoConnectionOrStatementExists() {
        jdbc.onConnect = new SQLException("no", "08001");
        CallFailedException unconnected = failure();
        assertThat(unconnected.submitted()).isFalse();
        assertThat(unconnected.serverJob()).isEqualTo(ServerJob.UNKNOWN);

        jdbc.onConnect = null;
        jdbc.onPrepare = new SQLException("[SQL0204] NX_COMMAND in NXDATA type *N not found.", "42704", -204);
        assertThat(failure().submitted()).isFalse();
        assertThat(jdbc.executions).isZero();
        assertThat(jdbc.closedConnections).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"08S01", "08003", "57014", "HY008", "38501", "58004"})
    void afterTheCallWasSentOnlyTheProgramKnowsWhatHappened(String state) {
        jdbc.onExecute = new SQLException("lost", state);
        CallFailedException failure = failure();
        assertThat(failure.submitted()).isTrue();
        assertThat(failure.serverJob()).isEqualTo(JdbcStandIn.JOB);
        assertThat(jdbc.executions).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"42704", "42884", "42501"})
    void aCallThatDb2RefusesNeverReachedTheProgram(String state) {
        jdbc.onExecute = new SQLException("refused", state);
        assertThat(failure().submitted()).isFalse();
    }

    @Test
    void aFailureOfTheDriverWhileReadingLeavesTheOutcomeOpen() {
        jdbc.onRead = new IllegalStateException("defect in the driver");
        assertThat(failure().submitted()).isTrue();
        assertThat(jdbc.closedConnections).isEqualTo(1);
    }

    @Test
    void aFailureToCloseDoesNotTakeAnAnswerAway() throws CallFailedException {
        jdbc.outputs.putAll(Map.of(8, "{}", 9, 200));
        jdbc.onClose = new SQLException("gone", "08S01");
        assertThat(procedure.call(Envelopes.transfer()).document()).isEqualTo("{}");
    }

    private CallFailedException failure() {
        return catchThrowableOfType(CallFailedException.class, () -> procedure.call(Envelopes.transfer()));
    }

    @Test
    void operationsChannelsAndUsersFitTheirParameters() {
        assertThat(Operation.values()).allSatisfy(operation -> assertThat(operation.name()).hasSizeLessThanOrEqualTo(24));
        assertThat(Channel.values()).allSatisfy(channel -> assertThat(channel.code()).hasSizeLessThanOrEqualTo(10));
    }

    /** The source of the procedure is the interface. The test needs the native tree beside this module. */
    @Test
    void theSourceOfTheProcedureDeclaresTheSameParameters() throws IOException {
        Path source = Path.of("../native/ibmi/qsqlsrc/nx_command.sqlprc");
        Assumptions.assumeTrue(Files.exists(source), "The native sources are not part of this checkout");
        String declaration = Files.readString(source);
        List<String> parameters = Arrays.stream(declaration.substring(declaration.indexOf("NX_COMMAND (") + 12,
                        declaration.indexOf("\n)")).split(",\n"))
                .map(line -> line.strip().replaceAll("\\s+", " "))
                .toList();
        assertThat(parameters).containsExactly(
                "in p_operation varchar(24)",
                "in p_channel varchar(10)",
                "in p_user_id varchar(10)",
                "in p_request_key varchar(" + CommandProcedure.REQUEST_KEY_LENGTH + ")",
                "in p_correlation varchar(64)",
                "in p_language varchar(2)",
                "in p_payload clob(" + CommandProcedure.PAYLOAD_BYTES + ") ccsid 1208",
                "out p_result clob(" + CommandProcedure.PAYLOAD_BYTES + ") ccsid 1208",
                "out p_http_status integer");
    }
}
