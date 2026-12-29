package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import java.math.BigDecimal;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** Many smaller cash journals that together reach the large cash threshold. */
@Component
class StructuringRule implements RiskRule {

    private final RiskFacts facts;

    StructuringRule(RiskFacts facts) {
        this.facts = facts;
    }

    @Override
    public String code() {
        return "R02_STRUCTURING";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting, Thresholds thresholds) {
        return Movement.cash(posting).flatMap(cash -> {
            BigDecimal threshold = thresholds.largeCash();
            RiskFacts.CashDay day = facts.cashDay(cash.account().cifNo(), posting.txnCode().code(), posting.header().businessDate());
            boolean structured = day.total().compareTo(threshold) >= 0 && day.largest().compareTo(threshold) < 0;
            return structured
                    ? Optional.of(cash.finding(day.total(), "Cash of " + day.total() + " IDR in journals below the threshold"))
                    : Optional.empty();
        });
    }
}
