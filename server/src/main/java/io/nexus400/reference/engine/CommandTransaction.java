package io.nexus400.reference.engine;

import io.nexus400.core.catalog.OperationDefinition;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.command.Operation;
import io.nexus400.reference.audit.AuditTrail;
import io.nexus400.reference.day.BusinessDay;
import io.nexus400.reference.day.BusinessDayStore;
import io.nexus400.reference.fault.FaultPoints;
import io.nexus400.sandbox.FaultPoint;
import java.time.Duration;
import java.time.LocalDate;
import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;
import org.springframework.stereotype.Component;

/** Checks 4 to 8 of the command contract. Each method is the body of one database transaction. */
@Component
class CommandTransaction {

    /** A committed first stage and the work that remains, if any. */
    record Outcome(CommandResult result, FollowUp followUp) {
    }

    private final IdempotencyStore idempotency;
    private final BusinessDayStore days;
    private final HandlerRegistry handlers;
    private final ApprovalGate approvals;
    private final AuditTrail audit;
    private final FaultPoints faults;

    CommandTransaction(IdempotencyStore idempotency, BusinessDayStore days, HandlerRegistry handlers, ApprovalGate approvals,
            AuditTrail audit, FaultPoints faults) {
        this.idempotency = idempotency;
        this.days = days;
        this.handlers = handlers;
        this.approvals = approvals;
        this.audit = audit;
        this.faults = faults;
    }

    Outcome perform(AcceptedCommand command, int attempt, long startedNanos) {
        CommandRequest request = command.request();
        handlers.admit(request.operation());
        idempotency.lock(request.requestKey());
        Optional<CommandResult> stored = idempotency.find(command);
        if (stored.isPresent()) {
            CommandResult replay = stored.get().replayedFor(request.correlationId(), attempt);
            audit.record(request, replay, days.current().businessDate(), elapsed(startedNanos));
            return new Outcome(replay, null);
        }

        BusinessDay day = businessDay(command.definition());
        Effect effect = apply(command, day.businessDate());
        CommandResult result = result(request, effect, day.businessDate(), attempt);
        if (result.status().stored()) {
            idempotency.save(command, result);
        }
        audit.record(request, result, result.businessDate(), elapsed(startedNanos));
        faults.hit(FaultPoint.BEFORE_COMMIT);
        return new Outcome(result, effect.followUp());
    }

    /** An approval may execute a financial command, and the day has to be locked before the approval request is. */
    private BusinessDay businessDay(OperationDefinition definition) {
        boolean mayPost = definition.financial() || Operation.APPROVE.name().equals(definition.code());
        BusinessDay day = mayPost ? days.hold() : days.current();
        if (definition.financial()) {
            day.requireOpen();
        }
        return day;
    }

    private Effect apply(AcceptedCommand command, LocalDate businessDate) {
        CommandRequest request = command.request();
        CommandContext context = new CommandContext(request.operation(), request.user(), null, request.channel(),
                request.requestKey(), null, null, request.correlationId(), businessDate);
        Prepared prepared = handlers.prepare(context, command.payload());
        return approvals.park(context, command.definition(), prepared.terms(), command.payload())
                .map(Effect::pendingApproval)
                .orElseGet(prepared::post);
    }

    /** @param attempt number of this try; only repetitions add to the attempts of the command */
    CommandResult finish(CommandResult firstStage, Supplier<Map<String, String>> followUp, int attempt) {
        idempotency.hold(firstStage.requestKey());
        Map<String, String> changes = followUp.get();
        if (changes.isEmpty()) {
            return firstStage;
        }
        CommandResult result = firstStage.withChanges(changes, firstStage.attempts() + attempt - 1);
        idempotency.replace(result);
        return result;
    }

    void recordRefusal(CommandRequest request, CommandResult result, long startedNanos) {
        audit.record(request, result, result.businessDate(), elapsed(startedNanos));
    }

    private static CommandResult result(CommandRequest request, Effect effect, LocalDate acceptedOn, int attempt) {
        return new CommandResult(effect.status(), request.operation(), request.requestKey(), effect.reference(), effect.approvalId(),
                effect.businessDate() == null ? acceptedOn : effect.businessDate(), ExecutionMode.REFERENCE, false,
                request.correlationId(), attempt, effect.error(), effect.result().isEmpty() ? null : effect.result());
    }

    private static Duration elapsed(long startedNanos) {
        return Duration.ofNanos(System.nanoTime() - startedNanos);
    }
}
