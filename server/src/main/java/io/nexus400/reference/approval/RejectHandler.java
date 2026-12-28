package io.nexus400.reference.approval;

import io.nexus400.core.command.Operation;
import io.nexus400.core.command.UserContext;
import io.nexus400.reference.approval.ApprovalRequest.Status;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import org.springframework.stereotype.Component;

@Component
class RejectHandler implements CommandHandler<RejectHandler.Payload> {

    record Payload(String approvalId, String reason) {
    }

    private final ApprovalDesk desk;

    RejectHandler(ApprovalDesk desk) {
        this.desk = desk;
    }

    @Override
    public Operation operation() {
        return Operation.REJECT;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        UserContext checker = context.maker();
        ApprovalRequest request = desk.claim(payload.approvalId(), checker);
        return Prepared.direct(() -> {
            desk.rejected(request, checker, payload.reason());
            return Effect.completed().decided(request.approvalId(), Status.REJECTED.name());
        });
    }
}
