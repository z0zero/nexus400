package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.parameter.ParameterStore;
import java.math.BigDecimal;
import java.util.Optional;
import org.springframework.stereotype.Component;

@Component
class HighRiskCustomerRule implements RiskRule {

    private final ParameterStore parameters;
    private final RiskFacts facts;

    HighRiskCustomerRule(ParameterStore parameters, RiskFacts facts) {
        this.parameters = parameters;
        this.facts = facts;
    }

    @Override
    public String code() {
        return "R05_HIGH_RISK_CIF";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting) {
        BigDecimal threshold = parameters.decimal("risk.highRiskCif.idr");
        return Movement.rupiahDebits(posting)
                .filter(debit -> debit.amount().compareTo(threshold) >= 0)
                .filter(debit -> facts.ratedHigh(debit.account().cifNo()))
                .map(debit -> debit.finding(debit.amount(), "Large debit of a customer rated HIGH"))
                .findFirst();
    }
}
