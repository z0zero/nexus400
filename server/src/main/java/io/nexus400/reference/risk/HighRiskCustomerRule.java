package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import java.util.Optional;
import org.springframework.stereotype.Component;

@Component
class HighRiskCustomerRule implements RiskRule {

    private final RiskFacts facts;

    HighRiskCustomerRule(RiskFacts facts) {
        this.facts = facts;
    }

    @Override
    public String code() {
        return "R05_HIGH_RISK_CIF";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting, Thresholds thresholds) {
        return Movement.rupiahDebits(posting)
                .filter(debit -> debit.amount().compareTo(thresholds.highRiskCustomer()) >= 0)
                .filter(debit -> facts.ratedHigh(debit.account().cifNo()))
                .map(debit -> debit.finding(debit.amount(), "Large debit of a customer rated HIGH"))
                .findFirst();
    }
}
