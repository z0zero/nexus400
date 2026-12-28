package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import java.util.Optional;
import org.springframework.stereotype.Component;

@Component
class LargeCashRule implements RiskRule {

    @Override
    public String code() {
        return "R01_LARGE_CASH";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting, Thresholds thresholds) {
        return Movement.cash(posting)
                .filter(cash -> cash.amount().compareTo(thresholds.largeCash()) >= 0)
                .map(cash -> cash.finding(cash.amount(), "Cash of " + cash.amount() + " IDR in one journal"));
    }
}
