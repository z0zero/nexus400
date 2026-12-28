package io.nexus400.reference.rail;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.batch.EmptySteps;
import io.nexus400.reference.ledger.JournalHeader;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Outgoing payments and the answers of the rail, which may come late or contradict what the bank decided meanwhile. */
@SandboxTest
@Import({RailIT.StandIn.class, EmptySteps.class})
class RailIT {

    /** Behaves like the synthetic rail, but a test can let something happen while the call is under way. */
    static class ObservedRail implements RailAdapter {
        private final RailAdapter synthetic = new SyntheticRailAdapter();
        private Consumer<PaymentOrder> meanwhile;
        private int calls;
        private boolean calledInTransaction;

        @Override
        public RailAnswer send(PaymentOrder order) {
            calls++;
            calledInTransaction = TransactionSynchronizationManager.isActualTransactionActive();
            meanwhile.accept(order);
            return synthetic.send(order);
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class StandIn {

        @Bean
        @Primary
        ObservedRail observedRail() {
            return new ObservedRail();
        }
    }

    private static final String PAYER = "001400000001";
    private static final String GOOD = "7000000001";
    private static final String REJECTING = "7000000999";
    private static final String SILENT = "7000000888";

    @Autowired
    private Bank bank;
    @Autowired
    private Api api;
    @Autowired
    private SandboxControl sandbox;
    @Autowired
    private ObservedRail rail;
    @Autowired
    private PaymentOrderStore orders;
    @Autowired
    private RailSettlement settlement;
    @Autowired
    private PlatformTransactionManager transactions;
    @Autowired
    private JdbcClient jdbc;

    private final String key = Bank.newKey();

    @BeforeEach
    void reset() {
        bank.reset();
        rail.calls = 0;
        rail.meanwhile = order -> { };
    }

    private CommandResult send(String user, String from, String destination, String amount) {
        return bank.execute(user, Operation.EXTERNAL_TRANSFER, key, Map.of("rail", "BIFAST", "fromAccountNo", from,
                "toBank", "SYNBANK", "toAccountNo", destination, "beneficiaryName", "Synthetic Payee", "amount", amount));
    }

    private CommandResult send(String destination) {
        return send(TELLER, PAYER, destination, "100000.00");
    }

    private static String orderStatus(CommandResult result) {
        assertPosted(result);
        return result.result().required("orderStatus").stringValue();
    }

    /** Status and adapter message of the only order. */
    private String order() {
        return jdbc.sql("select order_status || ': ' || coalesce(adapter_message, 'none') from v_payment_order").query(String.class).single();
    }

    private List<String> openExceptions() {
        return jdbc.sql("select exception_type from v_exception where exception_status = 'OPEN'").query(String.class).list();
    }

    /** Ends the order the way staff would while the rail has not answered yet. */
    private void resolve(String orderId, boolean settled) {
        new TransactionTemplate(transactions).executeWithoutResult(transaction -> {
            PaymentOrder order = orders.lock(orderId).orElseThrow();
            JournalHeader header = settlement.outgoing(order).header();
            if (settled) {
                settlement.settle(order, header);
            } else {
                settlement.reject(order, header);
            }
        });
    }

    @Test
    void anAcceptedPaymentIsSettledUnderTheNameOfItsMaker() {
        CommandResult result = send(GOOD);
        assertThat(orderStatus(result)).isEqualTo("SETTLED");
        assertThat(result.attempts()).isEqualTo(1);
        assertThat(rail.calledInTransaction).isFalse();
        assertThat(order()).isEqualTo("SETTLED: " + RailAnswer.ACCEPTED.message());
        assertThat(jdbc.sql("""
                        select txn_code || ' ' || maker || ' ' || channel || ' ' || origin_branch || ' ' || request_key from journal
                        order by journal_no desc limit 2
                        """).query(String.class).list())
                .containsExactly("EXS TELLER01 TELLER 001 " + key, "EXO TELLER01 TELLER 001 " + key);
        assertThat(bank.ledger(PAYER)).isEqualTo("12397500.00");

        assertThat(api.get(TELLER, "/api/v1/requests/{requestKey}", key).expect(200).text("/result/orderStatus")).isEqualTo("SETTLED");
        CommandResult again = send(GOOD);
        assertThat(again.replayed()).isTrue();
        assertThat(orderStatus(again)).isEqualTo("SETTLED");
        assertThat(rail.calls).isEqualTo(1);
        bank.assertReconciled();
    }

    @Test
    void aRejectedPaymentReturnsAmountAndFee() {
        assertThat(orderStatus(send(REJECTING))).isEqualTo("REJECTED");
        assertThat(order()).isEqualTo("REJECTED: " + RailAnswer.REJECTED.message());
        assertThat(bank.ledger(PAYER)).isEqualTo("12500000.00");
        bank.assertReconciled();
    }

    @Test
    void silenceLeavesThePaymentInDoubt() {
        CommandResult result = send(SILENT);
        assertThat(orderStatus(result)).isEqualTo("IN_DOUBT");
        assertThat(result.result().required("exceptionId").stringValue()).startsWith("EX");
        assertThat(openExceptions()).containsExactly("RAIL_TIMEOUT");
        bank.assertReconciled();
    }

    @Test
    void anApprovedPaymentIsSentByTheApproval() {
        CommandResult request = send("TELLER31", "003410000001", GOOD, "60000000.00");
        assertThat(request.status()).as("%s", request).isEqualTo(CommandStatus.PENDING_APPROVAL);
        String approval = Bank.newKey();
        for (int attempt = 0; attempt < 2; attempt++) {
            assertThat(orderStatus(bank.execute("HEADTLR31", Operation.APPROVE, approval, Map.of("approvalId", request.approvalId()))))
                    .isEqualTo("SETTLED");
        }
        assertThat(jdbc.sql("select distinct maker || '/' || checker || '/' || request_key from journal where txn_code in ('EXO', 'EXS')")
                .query(String.class).list()).containsExactly("TELLER31/HEADTLR31/" + key);
    }

    @Test
    void aStopBeforeTheCallLeavesTheOrderSentUntilTheEndOfDay() {
        sandbox.arm(FaultPoint.AFTER_OUTGOING_COMMIT, 1);
        assertThat(orderStatus(send(GOOD))).isEqualTo("SENT");
        assertThat(rail.calls).isZero();

        assertPosted(bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "100000000.00")));
        bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", "EOD", "businessDate", "2026-01-30"));
        assertThat(order()).isEqualTo("IN_DOUBT: none");
        assertThat(openExceptions()).containsExactly("RAIL_TIMEOUT");
        assertThat(api.get(TELLER, "/api/v1/requests/{requestKey}", key).expect(200).text("/result/orderStatus")).isEqualTo("SENT");
    }

    @Test
    void aBrokenRailCannotUndoTheDebit() {
        rail.meanwhile = order -> {
            throw new IllegalStateException("The rail is gone.");
        };
        assertThat(orderStatus(send(GOOD))).isEqualTo("SENT");
        assertThat(order()).isEqualTo("SENT: none");
        bank.assertReconciled();
    }

    @Test
    void anAnswerAfterTheDayStartedToCloseIsOnlyWrittenDown() {
        rail.meanwhile = order -> jdbc.sql("update business_day set state = 'CLOSING'").update();
        assertThat(orderStatus(send(GOOD))).isEqualTo("SENT");
        assertThat(order()).isEqualTo("SENT: " + RailAnswer.ACCEPTED.message());
        assertThat(openExceptions()).isEmpty();
        assertThat(jdbc.sql("select count(*) from journal where txn_code = 'EXS'").query(Long.class).single()).isZero();
    }

    @ParameterizedTest
    @CsvSource({REJECTING + ", true, 1", GOOD + ", true, 0", GOOD + ", false, 1", REJECTING + ", false, 0", SILENT + ", true, 0"})
    void onlyAnAnswerThatContradictsTheResolutionIsReported(String destination, boolean settled, int mismatches) {
        rail.meanwhile = order -> resolve(order.orderId(), settled);
        assertThat(orderStatus(send(destination))).isEqualTo("SENT");
        assertThat(openExceptions()).hasSize(mismatches).allMatch("RAIL_MISMATCH"::equals);
        assertThat(order()).startsWith(settled ? "SETTLED: " : "REJECTED: ");
        bank.assertReconciled();
    }

    @Test
    void aSettledPaymentTheRailRejectedLaterIsReturnedInFull() {
        rail.meanwhile = order -> resolve(order.orderId(), true);
        send(REJECTING);
        resolve("PO1", false);
        assertThat(order()).startsWith("REJECTED: ");
        assertThat(bank.ledger(PAYER)).isEqualTo("12500000.00");
        bank.assertReconciled();
    }

    @ParameterizedTest
    @CsvSource({"250000001.00, RAIL_AMOUNT_RANGE", "100.50, AMOUNT_SCALE", "12500000.00, INSUFFICIENT_FUNDS"})
    void theRailAndTheFeeLimitTheAmount(String amount, ErrorCode expected) {
        assertRefused(send(TELLER, PAYER, GOOD, amount), expected);
        assertThat(rail.calls).isZero();
    }
}
