package io.nexus400.reference.closing;

import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.recon.Reconciliation;
import org.springframework.stereotype.Component;

/** Reconciles the closed books. A difference opens an exception but does not stop the batch. */
@Component
class ReconcileStep implements BatchStep {

    private static final String TRIGGERED_BY = "BATCH";

    private final Reconciliation reconciliation;

    ReconcileStep(Reconciliation reconciliation) {
        this.reconciliation = reconciliation;
    }

    @Override
    public StepName name() {
        return StepName.RECONCILE;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        return new Tally(reconciliation.run(context.businessDate(), TRIGGERED_BY).checks().size(), 0);
    }
}
