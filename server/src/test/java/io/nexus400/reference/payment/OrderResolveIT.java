package io.nexus400.reference.payment;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.reference.recon.ExceptionStore;
import io.nexus400.reference.recon.ExceptionStore.NewException;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Staff end orders the rail left open. The scenarios cover who may do so; here it is what the decision writes. */
@SandboxTest
class OrderResolveIT {

    private static final String PAYER = "001400000003";
    private static final String MAKER = "BACKOFC01";
    private static final String CHECKER = "BACKOFC02";
    private static final String SILENT = "7000000888";
    private static final String GOOD = "7000000001";

    @Autowired
    private Bank bank;
    @Autowired
    private SandboxControl sandbox;
    @Autowired
    private ExceptionStore exceptions;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private String send(String destination) {
        CommandResult sent = bank.execute(TELLER, Operation.EXTERNAL_TRANSFER, Map.of("rail", "SKNBI", "fromAccountNo", PAYER,
                "toBank", "SYNBANK", "toAccountNo", destination, "beneficiaryName", "Synthetic Payee", "amount", "700000.00"));
        assertPosted(sent);
        return sent.result().required("orderId").stringValue();
    }

    private String sendWithoutAnswer() {
        sandbox.arm(FaultPoint.AFTER_OUTGOING_COMMIT, 1);
        return send(GOOD);
    }

    /** The rail took the order, the bank settled it, and then the rail said that it had refused it. */
    private String settledButContradicted() {
        String orderId = send(GOOD);
        exceptions.open(new NewException("RAIL_MISMATCH", LocalDate.of(2026, 1, 30), "000", new BigDecimal("700000.00"), "IDR", orderId,
                "Order is SETTLED.", "RAIL_MISMATCH:" + orderId));
        return orderId;
    }

    private CommandResult request(String orderId, String outcome) {
        return bank.execute(MAKER, Operation.ORDER_RESOLVE, Map.of("orderId", orderId, "outcome", outcome));
    }

    private CommandResult resolve(String orderId, String outcome) {
        CommandResult resolved = bank.approve(CHECKER, request(orderId, outcome));
        assertPosted(resolved);
        assertThat(resolved.result().required("orderId").stringValue()).isEqualTo(orderId);
        assertThat(resolved.result().required("orderStatus").stringValue()).isEqualTo(outcome);
        return resolved;
    }

    private String text(String sql, Object... parameters) {
        return jdbc.sql(sql).params(parameters).query(String.class).single();
    }

    @ParameterizedTest
    @CsvSource({"SETTLED, EXS, 4897100.00", "REJECTED, REV, 5600000.00"})
    void aResolutionPostsUnderItsOwnNamesAndClosesTheTimeout(String outcome, String txnCode, String balance) {
        String orderId = send(SILENT);
        CommandResult resolved = resolve(orderId, outcome);
        assertThat(text("""
                select txn_code || ' ' || maker || ' ' || checker || ' ' || origin_branch || ' ' || channel from journal where reference = ?
                """, resolved.reference())).isEqualTo(txnCode + " BACKOFC01 BACKOFC02 000 TELLER");
        assertThat(text("select order_status || ' ' || settlement_reference from v_payment_order where order_id = ?", orderId))
                .isEqualTo(outcome + " " + resolved.reference());
        assertThat(text("""
                select exception_type || ' ' || exception_status || ' ' || resolved_by || ' ' || coalesce(resolution_note, 'without a note')
                from v_exception
                """)).isEqualTo("RAIL_TIMEOUT RESOLVED BACKOFC01 without a note");
        assertThat(jdbc.sql("select distinct narrative from journal where txn_code in ('EXO', 'EXS', 'REV')").query(String.class).list())
                .containsExactly("Synthetic Payee");
        assertThat(bank.ledger(PAYER)).isEqualTo(balance);
        bank.assertReconciled();
    }

    @ParameterizedTest
    @CsvSource({"SETTLED, 4897100.00", "REJECTED, 5600000.00"})
    void anOrderThatWasNeverAnsweredHasNoExceptionToClose(String outcome, String balance) {
        resolve(sendWithoutAnswer(), outcome);
        assertThat(bank.count("exception_item")).isZero();
        assertThat(bank.ledger(PAYER)).isEqualTo(balance);
        bank.assertReconciled();
    }

    @Test
    void aTimeoutClosedByHandDoesNotStopTheResolution() {
        String orderId = send(SILENT);
        exceptions.resolve("RAIL_TIMEOUT", orderId, "BACKOFC02");
        resolve(orderId, "SETTLED");
        assertThat(text("select resolved_by from v_exception")).isEqualTo("BACKOFC02");
    }

    @Test
    void aContradictedSettlementIsTakenBackBeforeTheMoneyReturns() {
        String orderId = settledButContradicted();
        String settlement = text("select settlement_reference from v_payment_order");
        CommandResult resolved = resolve(orderId, "REJECTED");

        assertThat(jdbc.sql("""
                        select r.txn_code || ' of ' || o.txn_code from journal r join journal o on o.journal_no = r.reversal_of
                        order by r.journal_no
                        """).query(String.class).list()).containsExactly("REV of EXS", "REV of EXO");
        assertThat(text("select journal_status from v_journal where reference = ?", settlement)).isEqualTo("REVERSED");
        assertThat(text("select order_status || ' ' || settlement_reference from v_payment_order"))
                .isEqualTo("REJECTED " + resolved.reference());
        assertThat(text("select exception_type || ' ' || exception_status from v_exception")).isEqualTo("RAIL_MISMATCH RESOLVED");
        assertThat(bank.ledger(PAYER)).isEqualTo("5600000.00");
        bank.assertReconciled();
        assertRefused(request(orderId, "REJECTED"), ErrorCode.ORDER_NOT_IN_DOUBT);
    }

    @Test
    void aSettledOrderStaysSettledUnlessTheRailContradicts() {
        String orderId = settledButContradicted();
        assertRefused(request(orderId, "SETTLED"), ErrorCode.ORDER_NOT_IN_DOUBT);
        CommandResult request = request(orderId, "REJECTED");
        exceptions.resolve("RAIL_MISMATCH", orderId, "BACKOFC02");
        assertRefused(bank.approve(CHECKER, request), ErrorCode.ORDER_NOT_IN_DOUBT);
        assertRefused(request(orderId, "REJECTED"), ErrorCode.ORDER_NOT_IN_DOUBT);
        assertThat(bank.ledger(PAYER)).isEqualTo("4897100.00");
    }

    @Test
    void nothingReturnsToAClosedAccount() {
        String orderId = settledButContradicted();
        CommandResult early = request(orderId, "REJECTED");
        assertPosted(bank.approve("BRMGR01", bank.execute("CSR01", Operation.ACCOUNT_CLOSE,
                Map.of("accountNo", PAYER, "payoutAccountNo", "001400000001", "reason", "Moving"))));
        assertRefused(bank.approve(CHECKER, early), ErrorCode.ACCOUNT_CLOSED);
        assertRefused(request(orderId, "REJECTED"), ErrorCode.ACCOUNT_CLOSED);
        assertThat(text("select exception_status from v_exception")).isEqualTo("OPEN");
        bank.assertReconciled();
    }

    @Test
    void anInterruptedResolutionLeavesOrderAndExceptionAsTheyWere() {
        String orderId = settledButContradicted();
        CommandResult request = request(orderId, "REJECTED");
        long journals = bank.count("journal");
        sandbox.arm(FaultPoint.BEFORE_COMMIT, 1);
        assertRefused(bank.approve(CHECKER, request), ErrorCode.FAULT_INJECTED);
        assertThat(bank.count("journal")).isEqualTo(journals);
        assertThat(text("select order_status from v_payment_order")).isEqualTo("SETTLED");
        assertThat(text("select exception_status from v_exception")).isEqualTo("OPEN");

        assertPosted(bank.approve(CHECKER, request));
        assertThat(bank.count("journal")).isEqualTo(journals + 2);
        assertThat(bank.ledger(PAYER)).isEqualTo("5600000.00");
    }

    /** Requests for both outcomes were made while the order was open; whoever is approved first decides. */
    @Test
    void anOrderEndsOnceHoweverManyDecisionsArriveTogether() throws Exception {
        String orderId = send(SILENT);
        List<CommandResult> requests = IntStream.range(0, 8).mapToObj(number -> request(orderId, number % 2 == 0 ? "SETTLED" : "REJECTED"))
                .toList();
        List<CommandResult> results = Together.run(8, number -> bank.approve(CHECKER, requests.get(number)));

        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).singleElement()
                .satisfies(result -> assertThat(text("select settlement_reference from v_payment_order")).isEqualTo(result.reference()));
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(7)
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.ORDER_NOT_IN_DOUBT));
        bank.assertReconciled();
    }
}
