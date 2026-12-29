package io.nexus400.reference.engine;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.CommandError;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.EngineAvailability;
import io.nexus400.core.command.EngineInfo;
import io.nexus400.core.command.ExecutionMode;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.platform.Release;
import io.nexus400.reference.day.BusinessDay;
import io.nexus400.reference.day.BusinessDayStore;
import io.nexus400.reference.engine.TransactionRetry.Attempts;
import io.nexus400.reference.fault.FaultPoints;
import io.nexus400.reference.platform.DatabaseAwayException;
import io.nexus400.reference.platform.LostConnection;
import io.nexus400.sandbox.FaultPoint;
import java.time.LocalDate;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.TransactionException;

/** The Java and PostgreSQL engine. It turns every failure into a result; nothing escapes to the caller. */
@Component
class ReferenceEngine implements BankingEngine {

    private static final Logger LOG = LoggerFactory.getLogger(ReferenceEngine.class);
    private static final String NAME = "Reference engine (Java, PostgreSQL)";

    private final CommandIntake intake;
    private final CommandTransaction transaction;
    private final TransactionRetry retry;
    private final BusinessDayStore days;
    private final FaultPoints faults;
    private final Catalog catalog;
    private final Release release;

    ReferenceEngine(CommandIntake intake, CommandTransaction transaction, TransactionRetry retry, BusinessDayStore days,
            FaultPoints faults, Catalog catalog, Release release) {
        this.intake = intake;
        this.transaction = transaction;
        this.retry = retry;
        this.days = days;
        this.faults = faults;
        this.catalog = catalog;
        this.release = release;
    }

    @Override
    public CommandResult execute(CommandRequest request) {
        long started = System.nanoTime();
        Attempts attempts = new Attempts();
        try {
            AcceptedCommand command = intake.accept(request);
            CommandTransaction.Outcome outcome = retry.run(attempts, () -> transaction.perform(command, attempts.count(), started));
            return outcome.followUp() == null ? outcome.result() : finish(outcome);
        } catch (DatabaseAwayException away) {
            // Whoever waited for the database once need not wait again for a record of the refusal.
            LOG.error("Command {} could not reach the database: {}", request.operation(), away.getCause().getMessage());
            return refused(request, CommandStatus.FAILED, away, null, attempts);
        } catch (NxException refusal) {
            return refuse(request, refusal, attempts, started);
        } catch (RuntimeException defect) {
            LOG.error("Command {} failed unexpectedly", request.operation(), defect);
            ErrorCode code = LostConnection.leavesOutcomeOpen(defect) ? ErrorCode.OUTCOME_UNKNOWN : ErrorCode.INTERNAL_ERROR;
            return refuse(request, new NxException(code), attempts, started);
        }
    }

    /** The first stage is committed, so whatever happens here, its result is a truthful answer. */
    private CommandResult finish(CommandTransaction.Outcome firstStage) {
        try {
            faults.hit(FaultPoint.AFTER_OUTGOING_COMMIT);
            Supplier<Map<String, String>> completion = firstStage.followUp().call();
            Attempts attempts = new Attempts();
            return retry.run(attempts, () -> transaction.finish(firstStage.result(), completion, attempts.count()));
        } catch (RuntimeException failure) {
            LOG.warn("Follow-up of {} did not complete", firstStage.result().reference(), failure);
            return firstStage.result();
        }
    }

    private CommandResult refuse(CommandRequest request, NxException refusal, Attempts attempts, long started) {
        CommandStatus status = catalog.error(refusal.code()).technical() ? CommandStatus.FAILED : CommandStatus.REJECTED;
        try {
            return retry.run(new Attempts(), () -> {
                CommandResult result = refused(request, status, refusal, days.current().businessDate(), attempts);
                transaction.recordRefusal(request, result, started);
                return result;
            });
        } catch (RuntimeException failure) {
            LOG.error("The refusal of {} could not be audited", request.operation(), failure);
            return refused(request, status, refusal, null, attempts);
        }
    }

    private static CommandResult refused(CommandRequest request, CommandStatus status, NxException refusal, LocalDate businessDate,
            Attempts attempts) {
        return CommandResult.refused(request, status, CommandError.of(refusal), businessDate, ExecutionMode.REFERENCE, attempts.count());
    }

    @Override
    public EngineInfo info() {
        return new EngineInfo(ExecutionMode.REFERENCE, NAME, release.version());
    }

    @Override
    public EngineAvailability availability() {
        String problem = problem();
        return new EngineAvailability(problem == null, problem, Set.of(Operation.values()));
    }

    private String problem() {
        try {
            return days.find().map(BusinessDay::businessDate).isPresent() ? null : "The database is not seeded.";
        } catch (DataAccessException | TransactionException failure) {
            return "The database is not reachable.";
        }
    }
}
