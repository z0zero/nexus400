package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.util.Optional;

/** One risk rule. It sees a posting inside its transaction, after journal and balances are written. */
interface RiskRule {

    /**
     * Why a posting was flagged.
     *
     * @param accountNo the account concerned, or null
     * @param cifNo the customer concerned, or null
     */
    record Finding(String accountNo, String cifNo, BigDecimal amount, String detail) {
    }

    /** The rule code of the contract, for example R01_LARGE_CASH. */
    String code();

    Optional<Finding> evaluate(Posting posting, Thresholds thresholds);
}
