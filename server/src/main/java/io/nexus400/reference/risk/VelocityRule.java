package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.parameter.ParameterStore;
import java.util.Optional;
import org.springframework.stereotype.Component;

@Component
class VelocityRule implements RiskRule {

    private final ParameterStore parameters;
    private final RiskFacts facts;

    VelocityRule(ParameterStore parameters, RiskFacts facts) {
        this.parameters = parameters;
        this.facts = facts;
    }

    @Override
    public String code() {
        return "R03_VELOCITY";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting) {
        int threshold = parameters.integer("risk.velocity.count");
        return Movement.debits(posting)
                .filter(debit -> facts.debitJournals(debit.account().accountNo(), posting.header().businessDate()) >= threshold)
                .map(debit -> debit.finding(debit.amount(), "At least " + threshold + " customer debits on one business date"))
                .findFirst();
    }
}
