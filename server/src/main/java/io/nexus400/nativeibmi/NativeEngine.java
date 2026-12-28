package io.nexus400.nativeibmi;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.CommandError;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.EngineInfo;
import io.nexus400.core.command.ExecutionMode;
import java.util.Set;
import org.springframework.stereotype.Component;

/** The RPG engine on IBM i. Without a connection it refuses every command and says so; it never answers in place of IBM i. */
@Component
class NativeEngine implements BankingEngine {

    private static final String NAME = "Native engine (ILE RPG, Db2 for i)";

    @Override
    public CommandResult execute(CommandRequest request) {
        return CommandResult.refused(request, CommandStatus.FAILED, CommandError.of(NativeUnavailable.refusal()), null,
                ExecutionMode.NATIVE, 1);
    }

    @Override
    public EngineInfo info() {
        return new EngineInfo(ExecutionMode.NATIVE, NAME, "unknown", false, NativeUnavailable.REASON, Set.of());
    }
}
