package io.nexus400.reference.approval;

import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import org.springframework.stereotype.Component;

/** A request is valid on its own business date only, because its checks were made against that day. */
@Component
class ExpireApprovalsStep implements BatchStep {

    private final ApprovalStore approvals;

    ExpireApprovalsStep(ApprovalStore approvals) {
        this.approvals = approvals;
    }

    @Override
    public StepName name() {
        return StepName.EXPIRE_APPROVALS;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        return new Tally(approvals.expirePending(), 0);
    }
}
