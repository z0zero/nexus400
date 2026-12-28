package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.catalog.CatalogLoader;
import io.nexus400.core.command.CommandError;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.nativeibmi.CommandProcedure.Answer;
import io.nexus400.nativeibmi.EnvelopeReader.UnreadableEnvelopeException;
import java.time.LocalDate;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** Reads envelopes written by hand from the schema of the contract. No IBM i takes part: NATIVE VERIFICATION PENDING. */
class EnvelopeReaderTest {

    private final EnvelopeReader reader = new EnvelopeReader(CatalogLoader.load());

    @Test
    void aPostedCommandKeepsEverythingTheProgramSaid() {
        CommandResult result = read(Envelopes.posted(), 200);

        assertThat(result.status()).isEqualTo(CommandStatus.POSTED);
        assertThat(result.reference()).isEqualTo("NX1000042");
        assertThat(result.approvalId()).isNull();
        assertThat(result.businessDate()).isEqualTo(LocalDate.of(2026, 1, 30));
        assertThat(result.executionMode()).isEqualTo(ExecutionMode.NATIVE);
        assertThat(result.replayed()).isFalse();
        assertThat(result.attempts()).isEqualTo(2);
        assertThat(result.requestKey()).isEqualTo(Envelopes.KEY);
        assertThat(result.error()).isNull();
        assertThat(result.result().at("/riskFlags/0").stringValue()).isEqualTo("LARGE_VALUE");
    }

    @Test
    void aReplayAnswersWithTheCorrelationOfTheNewRequest() {
        String replay = Envelopes.posted().replace("\"replayed\":false", "\"replayed\":true").replace("corr-1", "corr-of-the-first");
        CommandResult result = read(replay, 200);
        assertThat(result.replayed()).isTrue();
        assertThat(result.correlationId()).isEqualTo("corr-1");
    }

    @Test
    void aPendingApprovalComesWithStatus202() {
        CommandResult result = read(Envelopes.pending(), 202);
        assertThat(result.status()).isEqualTo(CommandStatus.PENDING_APPROVAL);
        assertThat(result.approvalId()).isEqualTo("AP7");
        assertThat(result.result()).isNull();
    }

    @Test
    void aRefusalKeepsSymbolAndField() {
        CommandResult result = read(Envelopes.refused(Operation.TRANSFER_INTERNAL, "REJECTED", "NXB1106", "INSUFFICIENT_FUNDS"), 422);
        assertThat(result.status()).isEqualTo(CommandStatus.REJECTED);
        assertThat(result.error()).isEqualTo(new CommandError(ErrorCode.INSUFFICIENT_FUNDS, "amount", null));
    }

    /** The program does not repeat a key it finds invalid, but the client has to recognise its request. */
    @Test
    void anInvalidKeyIsReturnedToTheClientThatSentIt() {
        CommandRequest request = new CommandRequest(Operation.TRANSFER_INTERNAL, null, Envelopes.teller(), "short", null, "corr-1");
        String envelope = Envelopes.refused(Operation.TRANSFER_INTERNAL, "REJECTED", "NXB1301", "IDEMPOTENCY_KEY_REQUIRED")
                .replace("\"teller-0001-key\"", "null").replace("\"2026-01-30\"", "null");
        CommandResult result = reader.read(request, new Answer(envelope,
                CatalogLoader.load().error(ErrorCode.IDEMPOTENCY_KEY_REQUIRED).http(), JdbcStandIn.JOB));
        assertThat(result.requestKey()).isEqualTo("short");
        assertThat(result.businessDate()).isNull();
    }

    static Stream<Arguments> contradictions() {
        return Stream.of(
                Arguments.of("no document", null, 200),
                Arguments.of("no status", Envelopes.posted(), null),
                Arguments.of("cut off", Envelopes.posted().substring(0, 100), 200),
                Arguments.of("not an object", "[]", 200),
                Arguments.of("empty", "", 200),
                Arguments.of("missing member", Envelopes.posted().replace("\"attempts\":2,", ""), 200),
                Arguments.of("unknown status", Envelopes.posted().replace("POSTED", "DONE"), 200),
                Arguments.of("unknown symbol", Envelopes.refused(Operation.TRANSFER_INTERNAL, "REJECTED", "NXB1", "NEW_SYMBOL"), 422),
                Arguments.of("other operation", Envelopes.posted().replace("TRANSFER_INTERNAL", "REVERSAL"), 200),
                Arguments.of("other key", Envelopes.posted().replace(Envelopes.KEY, "teller-0002-key"), 200),
                Arguments.of("other engine", Envelopes.posted().replace("NATIVE", "REFERENCE"), 200),
                Arguments.of("other HTTP status", Envelopes.posted(), 500),
                Arguments.of("posted with an error", Envelopes.refused(Operation.TRANSFER_INTERNAL, "POSTED", "NXB1106",
                        "INSUFFICIENT_FUNDS"), 422),
                Arguments.of("rejected without an error", Envelopes.posted().replace("POSTED", "REJECTED"), 200));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("contradictions")
    void anAnswerThatCannotBeTrustedIsNotRepaired(String problem, String document, Integer httpStatus) {
        assertThatThrownBy(() -> reader.read(Envelopes.transfer(), new Answer(document, httpStatus, JdbcStandIn.JOB)))
                .isInstanceOf(UnreadableEnvelopeException.class);
    }

    private CommandResult read(String document, int httpStatus) {
        return reader.read(Envelopes.transfer(), new Answer(document, httpStatus, JdbcStandIn.JOB));
    }
}
