package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.parameter.ParameterStore;
import java.math.BigDecimal;
import java.util.Optional;
import org.springframework.stereotype.Component;

@Component
class ReactivatedAccountRule implements RiskRule {

    private final ParameterStore parameters;

    ReactivatedAccountRule(ParameterStore parameters) {
        this.parameters = parameters;
    }

    @Override
    public String code() {
        return "R04_REACTIVATED";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting) {
        BigDecimal threshold = parameters.decimal("risk.reactivated.idr");
        return Movement.debits(posting)
                .filter(debit -> posting.header().businessDate().equals(debit.account().reactivatedOn()))
                .filter(debit -> debit.amount().compareTo(threshold) >= 0)
                .map(debit -> debit.finding(debit.amount(), "Debit on the day a dormant account was reactivated"))
                .findFirst();
    }
}
