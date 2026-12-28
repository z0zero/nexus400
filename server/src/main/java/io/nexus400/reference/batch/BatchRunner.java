package io.nexus400.reference.batch;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.TransactionRetry;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * Runs the steps of a batch one after the other. Steps commit separately, while the transaction of the command stays open
 * around them and holds the run lock. That outer transaction also completes the run, together with the stored result of the command.
 */
@Component
class BatchRunner {

    private static final Logger LOG = LoggerFactory.getLogger(BatchRunner.class);
    private static final int MAX_DETAIL = 200;

    private final BatchRunStore runs;
    private final TransactionRetry transactions;
    private final JsonMapper mapper;

    BatchRunner(BatchRunStore runs, TransactionRetry transactions, JsonMapper mapper) {
        this.runs = runs;
        this.transactions = transactions;
        this.mapper = mapper;
    }

    /** @param failAt step that has to fail before it commits, or null */
    Effect run(BatchOrder order, List<BatchStep> steps, StepName failAt) {
        BatchRun run = transactions.runSeparately(() -> runs.start(order.kind(), order.businessDate(), order.userId()));
        BatchContext context = new BatchContext(run.runId(), order.kind(), order.businessDate(), order.correlationId());
        Set<StepName> completed = runs.steps(run.runId()).stream().filter(step -> "COMPLETED".equals(step.status()))
                .map(BatchRunStore.StepRecord::step).collect(Collectors.toSet());
        for (BatchStep step : steps) {
            if (completed.contains(step.name())) {
                continue;
            }
            try {
                execute(step, context, step.name() == failAt);
            } catch (RuntimeException failure) {
                return stopped(run, step.name(), failure);
            }
        }
        runs.complete(run.runId());
        return describe(Effect.completed(), run, BatchRun.Status.COMPLETED);
    }

    private void execute(BatchStep step, BatchContext context, boolean mustFail) {
        transactions.runSeparately(() -> {
            runs.startStep(context.runId(), step.name());
            return step;
        });
        List<BatchStep.Part> parts = step.parts(context);
        if (parts.isEmpty()) {
            transactions.runSeparately(() -> finishPart(step, context, new BatchStep.Tally(0, 0), true, mustFail));
        }
        for (int index = 0; index < parts.size(); index++) {
            BatchStep.Part part = parts.get(index);
            boolean last = index == parts.size() - 1;
            transactions.runSeparately(() -> finishPart(step, context, step.run(context, part), last, mustFail));
        }
    }

    private BatchStep finishPart(BatchStep step, BatchContext context, BatchStep.Tally tally, boolean last, boolean mustFail) {
        if (mustFail) {
            throw new NxException(ErrorCode.FAULT_INJECTED, "failAtStep", "Requested failure at " + step.name() + ".");
        }
        runs.addProgress(context.runId(), step.name(), tally, last);
        return step;
    }

    /** A precheck that finds an unmet condition refuses the command. Everything else is a failed run that can be resumed. */
    private Effect stopped(BatchRun run, StepName step, RuntimeException failure) {
        boolean refused = step == StepName.PRECHECK && failure instanceof NxException refusal
                && refusal.code() == ErrorCode.TILLS_STILL_OPEN;
        String detail = step + " failed" + (failure instanceof NxException known ? " with " + known.code() : "") + ".";
        transactions.runSeparately(() -> {
            if (refused && run.attemptCount() == 1) {
                runs.withdraw(run.runId());
            } else {
                runs.fail(run.runId(), step, detail.substring(0, Math.min(detail.length(), MAX_DETAIL)));
            }
            return run;
        });
        if (refused) {
            throw failure;
        }
        LOG.error("Batch run {} stopped at {}", run.runId(), step, failure);
        return describe(Effect.failed(new NxException(ErrorCode.BATCH_STEP_FAILED, null, detail)), run, BatchRun.Status.FAILED);
    }

    private Effect describe(Effect effect, BatchRun run, BatchRun.Status status) {
        return effect.with("runId", run.runId()).with("runStatus", status.name())
                .with("steps", mapper.valueToTree(runs.steps(run.runId())));
    }
}
