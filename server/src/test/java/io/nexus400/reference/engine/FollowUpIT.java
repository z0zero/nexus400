package io.nexus400.reference.engine;

import static io.nexus400.support.Bank.TELLER;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.Map;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** Work after the first commit, as a payment rail needs it, driven by a stand-in for one operation. */
@SandboxTest
@Import(FollowUpIT.StandIn.class)
class FollowUpIT {

    /** Answers a QRIS payment with a first stage and a follow-up the test controls. */
    static class Rail implements FollowUp {
        private int calls;
        private boolean calledInTransaction;
        private boolean broken;

        @Override
        public Supplier<Effect> call() {
            calls++;
            calledInTransaction = TransactionSynchronizationManager.isActualTransactionActive();
            if (broken) {
                throw new IllegalStateException("The rail does not answer.");
            }
            return () -> Effect.completed().with("stage", "settled");
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class StandIn {

        @Bean
        Rail rail() {
            return new Rail();
        }

        @Bean
        @Primary
        HandlerRegistry registryWithStandIn(ObjectProvider<CommandHandler<?>> handlers, JsonMapper mapper, Rail rail) {
            return new HandlerRegistry(handlers, mapper) {
                @Override
                public Prepared prepare(CommandContext context, ObjectNode payload) {
                    return context.operation() == Operation.QRIS_PAYMENT
                            ? Prepared.direct(() -> Effect.completed().with("stage", "sent").then(rail))
                            : super.prepare(context, payload);
                }
            };
        }
    }

    @Autowired
    private Bank bank;
    @Autowired
    private SandboxControl sandbox;
    @Autowired
    private Rail rail;

    private final String key = Bank.newKey();

    @BeforeEach
    void reset() {
        bank.reset();
        rail.calls = 0;
        rail.broken = false;
    }

    private String pay() {
        CommandResult result = bank.execute(TELLER, Operation.QRIS_PAYMENT, key,
                Map.of("merchantId", "M1", "fromAccountNo", "001400000001", "amount", "1.00"));
        assertThat(result.status()).as("%s", result).isEqualTo(CommandStatus.COMPLETED);
        return result.result().required("stage").stringValue() + (result.replayed() ? " again" : "");
    }

    @Test
    void theFinalResultReplacesTheStoredOne() {
        assertThat(pay()).isEqualTo("settled");
        assertThat(rail.calledInTransaction).isFalse();
        assertThat(pay()).isEqualTo("settled again");
        assertThat(rail.calls).isEqualTo(1);
    }

    @Test
    void aStopAfterTheFirstCommitLeavesTheFirstStage() {
        sandbox.arm(FaultPoint.AFTER_OUTGOING_COMMIT, 1);
        assertThat(pay()).isEqualTo("sent");
        assertThat(pay()).isEqualTo("sent again");
        assertThat(rail.calls).isZero();
    }

    @Test
    void aFailingRailCannotUndoTheFirstStage() {
        rail.broken = true;
        assertThat(pay()).isEqualTo("sent");
        assertThat(pay()).isEqualTo("sent again");
        assertThat(rail.calls).isEqualTo(1);
    }
}
