package io.nexus400.reference.approval;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.Operation;
import io.nexus400.core.command.UserContext;
import io.nexus400.reference.approval.ApprovalRequest.Status;
import io.nexus400.reference.day.BusinessDayStore;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.HandlerRegistry;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.staff.ReferenceStaffDirectory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Executes a parked request through the handler that prepared it, with the maker's identity and the checker as second person.
 * All checks run again. When one fails, the transaction rolls back and the request stays pending. The amount may have grown since,
 * for example by accrued interest, so the authority of the checker is compared with both amounts.
 */
@Component
class ApproveHandler implements CommandHandler<ApproveHandler.Payload> {

    record Payload(String approvalId) {
    }

    private final ApprovalDesk desk;
    private final HandlerRegistry handlers;
    private final ReferenceStaffDirectory staff;
    private final BusinessDayStore days;
    private final Catalog catalog;
    private final JsonMapper mapper;

    ApproveHandler(ApprovalDesk desk, HandlerRegistry handlers, ReferenceStaffDirectory staff, BusinessDayStore days, Catalog catalog,
            JsonMapper mapper) {
        this.desk = desk;
        this.handlers = handlers;
        this.staff = staff;
        this.days = days;
        this.catalog = catalog;
        this.mapper = mapper;
    }

    @Override
    public Operation operation() {
        return Operation.APPROVE;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        UserContext checker = context.maker();
        ApprovalRequest request = desk.claim(payload.approvalId(), checker);
        desk.requireAuthority(request.amount(), request.currency(), checker);
        if (catalog.operation(request.operation().name()).financial()) {
            days.current().requireOpen();
        }
        Prepared approved = handlers.prepare(asMaker(request, checker, context), mapper.readValue(request.payload(), ObjectNode.class));
        desk.requireAuthority(approved.terms().amount(), approved.terms().currency(), checker);
        return Prepared.direct(() -> {
            Effect effect = approved.post();
            desk.approved(request, checker, effect.reference());
            return effect.decided(request.approvalId(), Status.APPROVED.name());
        });
    }

    private CommandContext asMaker(ApprovalRequest request, UserContext checker, CommandContext context) {
        return new CommandContext(request.operation(), staff.user(request.maker()), checker,
                Channel.find(request.channel()).orElseThrow(), request.requestKey(), request.approvalId(), request.tillId(),
                context.correlationId(), context.businessDate());
    }
}
