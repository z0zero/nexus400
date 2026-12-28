package io.nexus400.reference.payment;

import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.JournalHeader;
import io.nexus400.reference.ledger.Posting;
import io.nexus400.reference.rail.PaymentOrder;
import io.nexus400.reference.rail.PaymentOrder.Status;
import io.nexus400.reference.rail.PaymentOrderStore;
import io.nexus400.reference.rail.RailSettlement;
import io.nexus400.reference.recon.ExceptionStore;
import org.springframework.stereotype.Component;

/**
 * Ends an order the way the rail confirmed it to staff. A settled order can only be rejected while the rail's contradiction is
 * open, because without one nobody claims that the money came back.
 */
@Component
class OrderResolveHandler implements CommandHandler<OrderResolveHandler.Payload> {

    record Payload(String orderId, Status outcome) {
    }

    private static final String TIMEOUT = "RAIL_TIMEOUT";
    private static final String MISMATCH = "RAIL_MISMATCH";

    private final PaymentOrderStore orders;
    private final AccountStore accounts;
    private final RailSettlement settlement;
    private final ExceptionStore exceptions;

    OrderResolveHandler(PaymentOrderStore orders, AccountStore accounts, RailSettlement settlement, ExceptionStore exceptions) {
        this.orders = orders;
        this.accounts = accounts;
        this.settlement = settlement;
        this.exceptions = exceptions;
    }

    @Override
    public Operation operation() {
        return Operation.ORDER_RESOLVE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        PaymentOrder order = orders.lock(payload.orderId())
                .orElseThrow(() -> NxException.onField(ErrorCode.ORDER_NOT_FOUND, "orderId"));
        if (order.maker().equals(context.maker().userId())) {
            throw NxException.onField(ErrorCode.SELF_APPROVAL_FORBIDDEN, "orderId");
        }
        boolean contradicted = order.status() == Status.SETTLED && payload.outcome() == Status.REJECTED
                && exceptions.isOpen(MISMATCH, order.orderId());
        if (order.status() != Status.SENT && order.status() != Status.IN_DOUBT && !contradicted) {
            throw notInDoubt(order);
        }
        if (payload.outcome() == Status.REJECTED) {
            AccountRules.requireNotClosed(AccountRules.existing(accounts.lock(order.accountNo()), order.accountNo(), "orderId"), "orderId");
        }

        String origin = context.originBranch(null);
        String summary = "Resolve " + order.rail() + " order " + order.orderId() + " as " + payload.outcome();
        return new Prepared(ApprovalTerms.withoutAmount(origin, summary).notDecidedBy(order.maker()), () -> {
            Posting posting = end(order, payload.outcome(), context.journalHeader(origin));
            closeException(order, contradicted, context.maker().userId());
            return Effect.posted(posting).with("orderId", order.orderId()).with("orderStatus", payload.outcome().name());
        });
    }

    private Posting end(PaymentOrder order, Status outcome, JournalHeader header) {
        return outcome == Status.SETTLED ? settlement.settle(order, header) : settlement.reject(order, header);
    }

    /**
     * An order that was sent has no exception yet, and a timeout may have been closed by hand before. The contradiction is different:
     * it is what allows this resolution, and the exception can be locked only now, so it must still be open.
     */
    private void closeException(PaymentOrder order, boolean contradicted, String userId) {
        String type = contradicted ? MISMATCH : TIMEOUT;
        boolean closed = exceptions.resolve(type, order.orderId(), userId, "Closed by the resolution of the order");
        if (contradicted && !closed) {
            throw notInDoubt(order);
        }
    }

    private static NxException notInDoubt(PaymentOrder order) {
        return new NxException(ErrorCode.ORDER_NOT_IN_DOUBT, "orderId", "Status is " + order.status() + ".");
    }
}
