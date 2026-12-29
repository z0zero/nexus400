package io.nexus400.reference.rail;

import io.nexus400.core.catalog.Branch;
import io.nexus400.core.catalog.Catalog;
import io.nexus400.reference.day.BusinessDay;
import io.nexus400.reference.day.BusinessDayStore;
import io.nexus400.reference.engine.FollowUp;
import io.nexus400.reference.rail.PaymentOrder.Status;
import io.nexus400.reference.recon.ExceptionStore;
import io.nexus400.reference.recon.ExceptionStore.NewException;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Sends an order to its rail and applies the answer in a transaction of its own.
 *
 * <p>Between the two commits the bank moves on: the end of day may have swept the order, or staff may have resolved it. An answer
 * that comes too late is written down but posts nothing, because somebody has already decided on the money.
 */
@Component
public class RailDelivery {

    static final String ORDER_STATUS = "orderStatus";

    /** Exception for an order without an answer. */
    public static final String TIMEOUT = "RAIL_TIMEOUT";
    /** Exception for an answer that contradicts what the bank has already decided. */
    public static final String MISMATCH = "RAIL_MISMATCH";

    private final RailAdapter adapter;
    private final PaymentOrderStore orders;
    private final RailSettlement settlement;
    private final BusinessDayStore days;
    private final ExceptionStore exceptions;
    private final Catalog catalog;

    RailDelivery(RailAdapter adapter, PaymentOrderStore orders, RailSettlement settlement, BusinessDayStore days,
            ExceptionStore exceptions, Catalog catalog) {
        this.adapter = adapter;
        this.orders = orders;
        this.settlement = settlement;
        this.days = days;
        this.exceptions = exceptions;
        this.catalog = catalog;
    }

    /** The follow-up of the command that posted the outgoing journal. */
    public FollowUp of(String orderId) {
        return () -> {
            RailAnswer answer = adapter.send(orders.find(orderId).orElseThrow());
            return () -> apply(orderId, answer);
        };
    }

    private Map<String, String> apply(String orderId, RailAnswer answer) {
        BusinessDay day = days.hold();
        PaymentOrder order = orders.lock(orderId).orElseThrow();
        orders.remember(orderId, answer);
        if (day.state() != BusinessDay.State.OPEN || order.status() != Status.SENT) {
            reportContradiction(order, answer, day);
            return Map.of();
        }
        return switch (answer) {
            case ACCEPTED -> {
                settlement.settle(order, settlement.outgoing(order).header());
                yield Map.of(ORDER_STATUS, Status.SETTLED.name());
            }
            case REJECTED -> {
                settlement.reject(order, settlement.outgoing(order).header());
                yield Map.of(ORDER_STATUS, Status.REJECTED.name());
            }
            case NO_ANSWER -> Map.of(ORDER_STATUS, Status.IN_DOUBT.name(), "exceptionId", putInDoubt(order, day));
        };
    }

    private void reportContradiction(PaymentOrder order, RailAnswer answer, BusinessDay day) {
        boolean contradiction = order.status() == Status.SETTLED && answer == RailAnswer.REJECTED
                || order.status() == Status.REJECTED && answer == RailAnswer.ACCEPTED;
        if (contradiction) {
            exceptions.open(exception(MISMATCH, order, day, "Order is " + order.status() + ". " + answer.message() + "."));
        }
    }

    /** Ends the waiting for all orders without an answer. The caller holds the business day exclusively. */
    public int sweepUnanswered(BusinessDay day) {
        List<PaymentOrder> unanswered = orders.lockUnanswered();
        unanswered.forEach(order -> putInDoubt(order, day));
        return unanswered.size();
    }

    private String putInDoubt(PaymentOrder order, BusinessDay day) {
        orders.markInDoubt(order.orderId());
        return exceptions.open(exception(TIMEOUT, order, day, "No answer from " + order.rail() + ".")).orElseThrow();
    }

    private NewException exception(String type, PaymentOrder order, BusinessDay day, String detail) {
        return new NewException(type, day.businessDate(), Branch.HEAD_OFFICE, order.amount(), catalog.baseCurrency().code(),
                order.orderId(), detail, type + ":" + order.orderId());
    }
}
