package io.nexus400.reference.batch;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.TransactionRetry;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;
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

    private final BatchRunStore runs;
    private final TransactionRetry transactions;
    private final JsonMapper mapper;
    private final BatchMetrics metrics;

    BatchRunner(BatchRunStore runs, TransactionRetry transactions, JsonMapper mapper, BatchMetrics metrics) {
        this.runs = runs;
        this.transactions = transactions;
        this.mapper = mapper;
        this.metrics = metrics;
    }

    /** @param failAt step that has to fail before it commits, or null */
    Effect run(BatchOrder order, List<BatchStep> steps, StepName failAt) {
        BatchRun run = transactions.runSeparately(() -> runs.start(order.kind(), order.businessDate(), order.userId()));
        BatchContext context = new BatchContext(run.runId(), order.kind(), order.businessDate(), order.correlationId());
        Set<StepName> completed = runs.steps(run.runId()).stream().filter(BatchRunStore.StepRecord::completed)
                .map(BatchRunStore.StepRecord::step).collect(Collectors.toSet());
        for (BatchStep step : steps) {
            if (completed.contains(step.name())) {
                continue;
            }
            long started = System.nanoTime();
            try {
                execute(step, run, context, step.name() == failAt);
                metrics.record(order.kind(), step.name(), StepOutcome.COMPLETED, started);
            } catch (RuntimeException failure) {
                String detail = step.name() + " failed" + (failure instanceof NxException known ? " with " + known.code() : "") + ".";
                StepOutcome outcome = settle(run, step.name(), failure, detail);
                metrics.record(order.kind(), step.name(), outcome, started);
                if (outcome == StepOutcome.REFUSED) {
                    throw failure;
                }
                if (outcome == StepOutcome.FAILED) {
                    LOG.error("Batch run {} stopped at {}", run.runId(), step.name(), failure);
                    return describe(Effect.failed(new NxException(ErrorCode.BATCH_STEP_FAILED, null, detail)), order, run,
                            BatchRun.Status.FAILED);
                }
                LOG.warn("Batch run {} goes on. {} was committed, only the answer got lost.", run.runId(), step.name(), failure);
            }
        }
        runs.complete(run.runId());
        return describe(Effect.completed(), order, run, BatchRun.Status.COMPLETED);
    }

    private void execute(BatchStep step, BatchRun run, BatchContext context, boolean mustFail) {
        commit(run, () -> {
            runs.startStep(run.runId(), step.name());
            return step;
        });
        List<BatchStep.Part> parts = step.parts(context);
        if (parts.isEmpty()) {
            commit(run, () -> finishPart(step, context, new BatchStep.Tally(0, 0), true, mustFail));
        }
        for (int index = 0; index < parts.size(); index++) {
            BatchStep.Part part = parts.get(index);
            boolean last = index == parts.size() - 1;
            commit(run, () -> finishPart(step, context, step.run(context, part), last, mustFail));
        }
    }

    /** A piece of the run that commits on its own, unless another server has taken the run over. */
    private <T> T commit(BatchRun run, Supplier<T> work) {
        return transactions.runSeparately(() -> {
            runs.hold(run);
            return work.get();
        });
    }

    private BatchStep finishPart(BatchStep step, BatchContext context, BatchStep.Tally tally, boolean last, boolean mustFail) {
        if (mustFail) {
            throw new NxException(ErrorCode.FAULT_INJECTED, "failAtStep", "Requested failure at " + step.name() + ".");
        }
        runs.addProgress(context.runId(), step.name(), tally, last);
        return step;
    }

    /**
     * Records that the run stops here. A precheck that finds an unmet condition refuses the command instead. The step may also have
     * committed after all: whoever loses the connection during a commit cannot know that, but the database does.
     */
    private StepOutcome settle(BatchRun run, StepName step, RuntimeException failure, String detail) {
        boolean refused = step == StepName.PRECHECK && failure instanceof NxException refusal
                && refusal.code() == ErrorCode.TILLS_STILL_OPEN;
        boolean stopped = commit(run, () -> {
            if (runs.completed(run.runId(), step)) {
                return false;
            }
            if (refused && run.attemptCount() == 1) {
                runs.withdraw(run.runId());
            } else {
                runs.fail(run.runId(), step, detail);
            }
            return true;
        });
        if (refused) {
            return StepOutcome.REFUSED;
        }
        return stopped ? StepOutcome.FAILED : StepOutcome.COMPLETED;
    }

    /** A start of day belongs to the day it opens, so the date is that of the run and not the one the bank had before. */
    private Effect describe(Effect effect, BatchOrder order, BatchRun run, BatchRun.Status status) {
        return effect.on(order.businessDate()).with("runId", run.runId()).with("runStatus", status.name())
                .with("steps", mapper.valueToTree(runs.steps(run.runId())));
    }
}
