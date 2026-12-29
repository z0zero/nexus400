package io.nexus400.reference;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static io.nexus400.support.Bank.transferPayload;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

@SandboxTest
class IdempotencyIT {

    private static final Map<String, String> PAYLOAD = transferPayload("001400000001", "001400000002", "100000.00");

    @Autowired
    private Bank bank;

    private final String key = Bank.newKey();

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @Test
    void aRepeatedKeyReturnsTheFirstResult() {
        CommandResult first = bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, PAYLOAD);
        CommandResult second = bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, PAYLOAD);
        assertPosted(first);
        assertThat(first.replayed()).isFalse();
        assertThat(second.replayed()).isTrue();
        assertThat(second.reference()).isEqualTo(first.reference());
    }

    @Test
    void aKeyCannotBeUsedForSomethingElse() {
        assertPosted(bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, PAYLOAD));
        CommandResult refused = bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key,
                transferPayload("001400000001", "001400000002", "200000.00"));
        assertRefused(refused, ErrorCode.IDEMPOTENCY_KEY_REUSED);
        assertThat(refused.error().field()).isEqualTo("requestKey");
        assertThat(refused.requestKey()).as("well-formed, so it is answered").isEqualTo(key);
        assertRefused(bank.execute("TELLER02", Operation.TRANSFER_INTERNAL, key, PAYLOAD), ErrorCode.IDEMPOTENCY_KEY_REUSED);
        assertThat(bank.ledger("001400000001")).isEqualTo("12400000.00");
    }

    @Test
    void aRefusedCommandLeavesTheKeyFree() {
        assertRefused(bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, transferPayload("001400000001", "001400000002", "20000000")),
                ErrorCode.INSUFFICIENT_FUNDS);
        assertPosted(bank.execute(TELLER, Operation.TRANSFER_INTERNAL, key, PAYLOAD));
    }
}
