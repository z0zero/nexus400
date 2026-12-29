package io.nexus400.reference.batch;

import io.nexus400.core.catalog.BatchKind;
import java.util.List;

/** Batch steps of the contract. */
public enum StepName {
    PRECHECK, EXPIRE_APPROVALS, LOAN_AUTODEBIT, SAVINGS_ACCRUAL, TD_ACCRUAL, DORMANCY, RECONCILE, GL_SNAPSHOT, AUDIT_SEAL, CLOSE_DAY,
    INTEREST_CAPITALISATION, MONTHLY_FEE, PL_CLOSE, ROLL_DATE, TD_MATURITY, LOAN_DUE, OPEN_DAY;

    /** The steps of a batch in the order they run. */
    static List<StepName> of(BatchKind kind) {
        return switch (kind) {
            case EOD -> List.of(PRECHECK, EXPIRE_APPROVALS, LOAN_AUTODEBIT, SAVINGS_ACCRUAL, TD_ACCRUAL, DORMANCY, RECONCILE, GL_SNAPSHOT,
                    AUDIT_SEAL, CLOSE_DAY);
            case EOM -> List.of(PRECHECK, INTEREST_CAPITALISATION, MONTHLY_FEE, RECONCILE, GL_SNAPSHOT);
            case EOY -> List.of(PRECHECK, PL_CLOSE, RECONCILE, GL_SNAPSHOT);
            case SOD -> List.of(PRECHECK, ROLL_DATE, TD_MATURITY, LOAN_DUE, OPEN_DAY);
        };
    }
}
