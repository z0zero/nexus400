package io.nexus400.nativeibmi;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.CommandError;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.EngineAvailability;
import io.nexus400.core.command.EngineInfo;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.nativeibmi.CommandProcedure.Answer;
import io.nexus400.nativeibmi.CommandProcedure.CallFailedException;
import io.nexus400.nativeibmi.EnvelopeReader.UnreadableEnvelopeException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * The RPG engine on IBM i. When it cannot be reached it refuses the command and says so; it never answers in place of the IBM i.
 *
 * <p>A command is sent once. When the answer is lost, the posting may exist, so the refusal says that the outcome is unknown and the
 * client asks for the stored result of its request key.
 */
@Component
class NativeEngine implements BankingEngine {

    static final String NOT_SENT = "The command was not sent. ";

    private static final Logger LOG = LoggerFactory.getLogger(NativeEngine.class);

    private static final String NAME = "Native engine (ILE RPG, Db2 for i)";
    private static final String UNKNOWN_VERSION = "unknown";

    private final CommandProcedure procedure;
    private final EnvelopeReader envelopes;
    private final NativeService service;

    NativeEngine(CommandProcedure procedure, EnvelopeReader envelopes, NativeService service) {
        this.procedure = procedure;
        this.envelopes = envelopes;
        this.service = service;
    }

    @Override
    public CommandResult execute(CommandRequest request) {
        try {
            Answer answer = procedure.call(request);
            return read(request, answer);
        } catch (CallFailedException failure) {
            return unavailable(request, failure.submitted(), failure.serverJob(), NativeFailure.of(failure.getCause()));
        }
    }

    private CommandResult read(CommandRequest request, Answer answer) {
        CommandResult result;
        try {
            result = envelopes.read(request, answer);
        } catch (UnreadableEnvelopeException unreadable) {
            return unavailable(request, true, answer.serverJob(),
                    new NativeFailure("The answer of the IBM i could not be understood.", true, unreadable.getMessage()));
        }
        if (result.error() != null && result.error().code() == ErrorCode.NATIVE_OPERATION_UNSUPPORTED) {
            service.operationIsMissing(request.operation());
        }
        LOG.atInfo()
                .addKeyValue("operation", request.operation())
                .addKeyValue("serverJob", answer.serverJob())
                .log("NX_COMMAND {} correlation {} was answered by job {} with {}", request.operation(), request.correlationId(),
                        answer.serverJob(), result.status());
        return result;
    }

    private static CommandResult unavailable(CommandRequest request, boolean submitted, String serverJob, NativeFailure failure) {
        LOG.atError()
                .addKeyValue("operation", request.operation())
                .addKeyValue("serverJob", serverJob)
                .addKeyValue("outcomeUnknown", submitted)
                .log("NX_COMMAND {} correlation {} in job {} failed {}: {} [{}]", request.operation(), request.correlationId(), serverJob,
                        submitted ? "with unknown outcome" : "before it was sent", failure.reason(), failure.identifiers());
        CommandError error = submitted ? new CommandError(ErrorCode.OUTCOME_UNKNOWN, null, failure.reason())
                : new CommandError(ErrorCode.NATIVE_UNAVAILABLE, null, NOT_SENT + failure.reason());
        return CommandResult.refused(request, CommandStatus.FAILED, error, null, ExecutionMode.NATIVE, 1);
    }

    @Override
    public EngineInfo info() {
        String build = service.state().buildId();
        return new EngineInfo(ExecutionMode.NATIVE, NAME, build == null ? UNKNOWN_VERSION : build);
    }

    @Override
    public EngineAvailability availability() {
        ServiceState state = service.state();
        return new EngineAvailability(state.usable(), state.problem(), service.offeredOperations());
    }
}
