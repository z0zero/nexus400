package io.nexus400.reference.batch;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.HolidayCalendar;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.day.BusinessDay;
import io.nexus400.reference.day.BusinessDayStore;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.rules.BatchSequence;
import io.nexus400.rules.CalendarRules;
import io.nexus400.sandbox.SandboxProperties;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;

/** Decides whether a batch may run now and hands it to the runner. */
@Component
class BatchRunHandler implements CommandHandler<BatchRunHandler.Payload> {

    record Payload(BatchKind kind, LocalDate businessDate, String failAtStep) {
    }

    private final BatchSteps steps;
    private final BatchRunStore runs;
    private final BatchRunner runner;
    private final BusinessDayStore days;
    private final HolidayCalendar calendar;
    private final boolean sandbox;

    BatchRunHandler(BatchSteps steps, BatchRunStore runs, BatchRunner runner, BusinessDayStore days, Catalog catalog,
            SandboxProperties sandbox) {
        this.steps = steps;
        this.runs = runs;
        this.runner = runner;
        this.days = days;
        this.calendar = catalog.calendar();
        this.sandbox = sandbox.enabled();
    }

    @Override
    public Operation operation() {
        return Operation.BATCH_RUN;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public boolean complete() {
        return steps.missing().isEmpty();
    }

    @Override
    public void validate(Payload payload) {
        faultStep(payload);
    }

    /** Comes before the request key, or a repeated request would wait for the whole batch instead of being refused. */
    @Override
    public void admit() {
        if (!runs.tryRunLock()) {
            throw new NxException(ErrorCode.BATCH_SEQUENCE, null, "Another batch is running.");
        }
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        List<BatchStep> plan = steps.of(payload.kind());
        Optional<BatchRun> earlier = runs.find(payload.kind(), payload.businessDate());
        if (earlier.isEmpty()) {
            requireDue(payload.kind(), payload.businessDate());
        } else if (earlier.get().status() == BatchRun.Status.COMPLETED) {
            throw new NxException(ErrorCode.BATCH_ALREADY_COMPLETED, null, "See run " + earlier.get().runId() + ".");
        }
        BatchOrder order = new BatchOrder(payload.kind(), payload.businessDate(), context.maker().userId(), context.correlationId());
        return Prepared.direct(() -> runner.run(order, plan, faultStep(payload)));
    }

    private StepName faultStep(Payload payload) {
        if (payload.failAtStep() == null) {
            return null;
        }
        return Stream.of(StepName.values())
                .filter(step -> sandbox && step.name().equals(payload.failAtStep()) && StepName.of(payload.kind()).contains(step))
                .findFirst()
                .orElseThrow(() -> NxException.onField(ErrorCode.VALIDATION_FAILED, "failAtStep"));
    }

    private void requireDue(BatchKind kind, LocalDate businessDate) {
        BusinessDay day = days.current();
        LocalDate expected = kind == BatchKind.SOD ? CalendarRules.next(day.businessDate(), calendar) : day.businessDate();
        if (!businessDate.equals(expected)) {
            throw new NxException(ErrorCode.NOT_BUSINESS_DAY, "businessDate", "Expected " + expected + ".");
        }
        BatchSequence.Due due = BatchSequence.next(day.businessDate(), day.state() == BusinessDay.State.OPENING,
                runs.completedKinds(day.businessDate()), calendar);
        boolean dayFits = day.state() == (kind == BatchKind.EOD ? BusinessDay.State.OPEN : BusinessDay.State.CLOSED);
        if (due.kind() != kind || !dayFits) {
            throw new NxException(ErrorCode.BATCH_SEQUENCE, "kind", due.kind() + " for " + due.businessDate() + " is due.");
        }
    }
}
