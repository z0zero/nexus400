package io.nexus400.reference.deposit;

import io.nexus400.core.command.Operation;
import io.nexus400.reference.deposit.TermDeposit.Instruction;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import org.springframework.stereotype.Component;

/** Replaces what happens at the next maturity. Also possible while the day is closed, so it can meet the maturity step. */
@Component
class TdInstructionHandler implements CommandHandler<TdInstructionHandler.Payload> {

    record Payload(String accountNo, Instruction instruction) {
    }

    private final ActiveDeposits active;
    private final TermDepositStore deposits;

    TdInstructionHandler(ActiveDeposits active, TermDepositStore deposits) {
        this.active = active;
        this.deposits = deposits;
    }

    @Override
    public Operation operation() {
        return Operation.TD_INSTRUCTION;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        active.lock(context, payload.accountNo(), "accountNo");
        return Prepared.direct(() -> {
            deposits.changeInstruction(payload.accountNo(), payload.instruction());
            return Effect.completed().with("accountNo", payload.accountNo());
        });
    }
}
