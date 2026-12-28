package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.parameter.ParameterStore;
import java.math.BigDecimal;
import java.util.Optional;
import org.springframework.stereotype.Component;

@Component
class LargeCashRule implements RiskRule {

    static final String THRESHOLD = "risk.largeCash.idr";

    private final ParameterStore parameters;

    LargeCashRule(ParameterStore parameters) {
        this.parameters = parameters;
    }

    @Override
    public String code() {
        return "R01_LARGE_CASH";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting) {
        BigDecimal threshold = parameters.decimal(THRESHOLD);
        return Movement.cash(posting)
                .filter(cash -> cash.amount().compareTo(threshold) >= 0)
                .map(cash -> cash.finding(cash.amount(), "Cash of " + cash.amount() + " IDR in one journal"));
    }
}
