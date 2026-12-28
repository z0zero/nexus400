package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import java.util.Optional;
import org.springframework.stereotype.Component;

@Component
class VelocityRule implements RiskRule {

    private final RiskFacts facts;

    VelocityRule(RiskFacts facts) {
        this.facts = facts;
    }

    @Override
    public String code() {
        return "R03_VELOCITY";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting, Thresholds thresholds) {
        return Movement.debits(posting)
                .filter(debit -> facts.debitJournals(debit.account().accountNo(), posting.header().businessDate()) >= thresholds.velocity())
                .map(debit -> debit.finding(debit.amount(), "At least " + thresholds.velocity() + " customer debits on one business date"))
                .findFirst();
    }
}
