package io.nexus400.reference;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/** The slice through every layer of the engine: transfer, reversal under four eyes, reconciliation. */
@SandboxTest
class BandungTransferIT {

    private static final String DINA = "001400000001";
    private static final String RAKA = "001400000002";

    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @Test
    void transferMovesMoneyAndItsApprovedReversalRestoresIt() {
        CommandResult transfer = bank.transfer(DINA, RAKA, "500000.00");
        assertPosted(transfer);
        assertThat(transfer.reference()).isEqualTo("NX40019");
        assertThat(bank.ledger(DINA)).isEqualTo("12000000.00");
        assertThat(bank.ledger(RAKA)).isEqualTo("8300000.00");
        bank.assertReconciled();

        CommandResult request = bank.execute(TELLER, Operation.REVERSAL,
                Map.of("reference", transfer.reference(), "reason", "Customer correction"));
        assertThat(request.status()).isEqualTo(CommandStatus.PENDING_APPROVAL);
        assertThat(bank.ledger(DINA)).as("nothing moves before the approval").isEqualTo("12000000.00");

        assertPosted(bank.execute(HEAD_TELLER, Operation.APPROVE, Map.of("approvalId", request.approvalId())));
        assertThat(bank.ledger(DINA)).isEqualTo("12500000.00");
        assertThat(bank.ledger(RAKA)).isEqualTo("7800000.00");
        bank.assertReconciled();
    }
}
