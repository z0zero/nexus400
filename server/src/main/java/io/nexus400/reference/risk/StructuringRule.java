package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.parameter.ParameterStore;
import java.math.BigDecimal;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** Many smaller cash journals that together reach the large cash threshold. */
@Component
class StructuringRule implements RiskRule {

    private final ParameterStore parameters;
    private final RiskFacts facts;

    StructuringRule(ParameterStore parameters, RiskFacts facts) {
        this.parameters = parameters;
        this.facts = facts;
    }

    @Override
    public String code() {
        return "R02_STRUCTURING";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting) {
        return Movement.cash(posting).flatMap(cash -> {
            BigDecimal threshold = parameters.decimal(LargeCashRule.THRESHOLD);
            RiskFacts.CashDay day = facts.cashDay(cash.account().cifNo(), posting.txnCode().code(), posting.header().businessDate());
            boolean structured = day.total().compareTo(threshold) >= 0 && day.largest().compareTo(threshold) < 0;
            return structured
                    ? Optional.of(cash.finding(day.total(), "Cash of " + day.total() + " IDR in journals below the threshold"))
                    : Optional.empty();
        });
    }
}
