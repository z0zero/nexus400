package io.nexus400.reference.rail;

import org.springframework.stereotype.Component;

/** Stands in for every rail. It sends nothing anywhere; the last digits of the destination account decide the answer. */
@Component
class SyntheticRailAdapter implements RailAdapter {

    private static final String REJECTING = "999";
    private static final String SILENT = "888";

    @Override
    public RailAnswer send(PaymentOrder order) {
        if (order.toAccountNo().endsWith(REJECTING)) {
            return RailAnswer.REJECTED;
        }
        return order.toAccountNo().endsWith(SILENT) ? RailAnswer.NO_ANSWER : RailAnswer.ACCEPTED;
    }
}
