package io.nexus400.reference.risk;

import io.nexus400.reference.ledger.Posting;
import java.util.Optional;
import org.springframework.stereotype.Component;

@Component
class ReactivatedAccountRule implements RiskRule {

    @Override
    public String code() {
        return "R04_REACTIVATED";
    }

    @Override
    public Optional<Finding> evaluate(Posting posting, Thresholds thresholds) {
        return Movement.rupiahDebits(posting)
                .filter(debit -> posting.header().businessDate().equals(debit.account().reactivatedOn()))
                .filter(debit -> debit.amount().compareTo(thresholds.reactivated()) >= 0)
                .map(debit -> debit.finding(debit.amount(), "Debit on the day the account was reactivated"))
                .findFirst();
    }
}
