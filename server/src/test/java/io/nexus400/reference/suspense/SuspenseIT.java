package io.nexus400.reference.suspense;

import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.sandbox.FaultPoint;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Money that arrives finds its account or waits in suspense, and leaves suspense once. */
@SandboxTest
class SuspenseIT {

    private static final String MAKER = "BACKOFC01";
    private static final String CHECKER = "BACKOFC02";
    private static final String RECEIVER = "001400000003";
    private static final String UNKNOWN = "001400009999";

    @Autowired
    private Bank bank;
    @Autowired
    private SandboxControl sandbox;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private static Map<String, String> credit(String toAccountNo, String amount) {
        return Map.of("rail", "SKNBI", "toAccountNo", toAccountNo, "amount", amount, "senderBank", "SYNBANK",
                "senderName", "Synthetic Sender");
    }

    private CommandResult receive(String toAccountNo, String amount) {
        return bank.executeOn(Channel.RAIL, Operation.INCOMING_CREDIT, Bank.newKey(), credit(toAccountNo, amount));
    }

    private String park(String amount) {
        CommandResult parked = receive(UNKNOWN, amount);
        assertPosted(parked);
        return parked.result().required("suspenseId").stringValue();
    }

    private CommandResult request(String suspenseId, String action, String accountNo) {
        Map<String, String> payload = new HashMap<>(Map.of("suspenseId", suspenseId, "action", action));
        payload.put("accountNo", accountNo);
        return bank.execute(MAKER, Operation.SUSPENSE_RESOLVE, payload);
    }

    private String text(String sql, Object... parameters) {
        return jdbc.sql(sql).params(parameters).query(String.class).single();
    }

    private List<String> lines(String reference) {
        return jdbc.sql("""
                        select l.dr_cr || ' ' || l.branch_code || ' ' || coalesce(l.account_no, l.gl_code) || ' ' || l.amount
                        from journal_line l join journal j on j.journal_no = l.journal_no
                        where j.reference = ? order by l.line_no
                        """).param(reference).query(String.class).list();
    }

    @Test
    void aMatchedCreditIsCustomerActivityAndNamesTheSender() {
        CommandResult received = receive("002400000001", "1250000");
        assertPosted(received);
        assertThat(received.result().has("suspenseId")).isFalse();
        assertThat(lines(received.reference())).containsExactly("D 000 1120 1250000.00", "C 002 002400000001 1250000.00",
                "C 000 1900 1250000.00", "D 002 1900 1250000.00");
        assertThat(text("select txn_code || ' ' || origin_branch || ' ' || channel || ': ' || narrative from journal where reference = ?",
                received.reference())).isEqualTo("EXI 000 RAIL: Synthetic Sender, SYNBANK");
        assertThat(text("select last_customer_txn_on from account where account_no = '002400000001'")).isEqualTo("2026-01-30");
        bank.assertReconciled();
    }

    @ParameterizedTest
    @CsvSource({
        "001400009999, NONE, ACTIVE, ACCOUNT_NOT_FOUND",
        "001500000001, NONE, ACTIVE, PRODUCT_NOT_ELIGIBLE",
        "001400000003, CREDIT, ACTIVE, ACCOUNT_RESTRICTED",
        "001400000003, ALL, DORMANT, ACCOUNT_RESTRICTED",
        "001400000006, NONE, DORMANT, ACCOUNT_DORMANT",
        "001420000001, NONE, DORMANT, ACCOUNT_DORMANT",
        "001420000001, NONE, ACTIVE, CURRENCY_MISMATCH"
    })
    void moneyThatCannotReachItsAccountWaitsWithTheReason(String accountNo, String restriction, String status, String reason) {
        jdbc.sql("update account set restriction = ?, status = ? where account_no = ?").params(restriction, status, accountNo).update();
        CommandResult received = receive(accountNo, "300000");
        assertPosted(received);
        assertThat(lines(received.reference())).containsExactly("D 000 1120 300000.00", "C 000 2300 300000.00");
        assertThat(text("""
                select rail || ' ' || to_account_no || ' ' || amount || ' ' || reason || ' ' || suspense_status || ' ' || reference
                from v_suspense where suspense_id = ?
                """, received.result().required("suspenseId").stringValue()))
                .isEqualTo("SKNBI " + accountNo + " 300000.00 " + reason + " OPEN " + received.reference());
        bank.assertReconciled();
    }

    @Test
    void whateverTheRailSendsAsAccountIsKept() {
        String nonsense = "\u00c5 7/".repeat(35);
        assertPosted(receive(nonsense, "1000"));
        assertThat(text("select to_account_no from v_suspense")).isEqualTo(nonsense);
    }

    @Test
    void anInactiveAccountReceivesMoneyAndStaysInactive() {
        jdbc.sql("update account set status = 'INACTIVE' where account_no = ?").param(RECEIVER).update();
        assertPosted(receive(RECEIVER, "1000"));
        assertThat(bank.ledger(RECEIVER)).isEqualTo("5601000.00");
        assertThat(text("select status from account where account_no = ?", RECEIVER)).isEqualTo("INACTIVE");
        assertThat(bank.count("suspense_item")).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {RECEIVER, UNKNOWN})
    void anInterruptedCreditCanBeSentAgainAndPostsOnce(String accountNo) {
        String key = Bank.newKey();
        long journals = bank.count("journal");
        sandbox.arm(FaultPoint.BEFORE_COMMIT, 1);
        assertRefused(bank.executeOn(Channel.RAIL, Operation.INCOMING_CREDIT, key, credit(accountNo, "1000")), ErrorCode.FAULT_INJECTED);
        assertThat(bank.count("journal")).isEqualTo(journals);
        assertThat(bank.count("suspense_item")).isZero();

        CommandResult posted = bank.executeOn(Channel.RAIL, Operation.INCOMING_CREDIT, key, credit(accountNo, "1000"));
        CommandResult repeated = bank.executeOn(Channel.RAIL, Operation.INCOMING_CREDIT, key, credit(accountNo, "1000"));
        assertPosted(posted);
        assertThat(repeated.replayed()).isTrue();
        assertThat(repeated.result()).isEqualTo(posted.result());
        assertThat(bank.count("journal")).isEqualTo(journals + 1);
        bank.assertReconciled();
    }

    @Test
    void aCreditFromSuspenseIsNoCustomerActivity() {
        jdbc.sql("update account set last_customer_txn_on = '2026-01-02' where account_no = ?").param(RECEIVER).update();
        String suspenseId = park("300000");
        CommandResult resolved = bank.approve(CHECKER, request(suspenseId, "CREDIT_ACCOUNT", RECEIVER));
        assertPosted(resolved);
        assertThat(lines(resolved.reference())).containsExactly("D 000 2300 300000.00", "C 001 001400000003 300000.00",
                "C 000 1900 300000.00", "D 001 1900 300000.00");
        assertThat(text("select origin_branch || ' ' || maker || ' ' || checker || ': ' || narrative from journal where reference = ?",
                resolved.reference())).isEqualTo("000 BACKOFC01 BACKOFC02: Credit of " + suspenseId);
        assertThat(text("select suspense_status || ' ' || resolution_reference from v_suspense"))
                .isEqualTo("RESOLVED " + resolved.reference());
        assertThat(text("select last_customer_txn_on from account where account_no = ?", RECEIVER)).isEqualTo("2026-01-02");
        bank.assertReconciled();
    }

    @Test
    void aReturnGoesBackToTheRailItCameFrom() {
        CommandResult resolved = bank.approve(CHECKER, request(park("400000"), "RETURN", null));
        assertPosted(resolved);
        assertThat(lines(resolved.reference())).containsExactly("D 000 2300 400000.00", "C 000 1120 400000.00");
        bank.assertReconciled();
    }

    @ParameterizedTest
    @CsvSource({
        "SU999999, , SUSPENSE_NOT_OPEN, suspenseId",
        "SU1, , VALIDATION_FAILED, accountNo",
        "SU1, 001400009999, ACCOUNT_NOT_FOUND, accountNo",
        "SU1, 001500000001, PRODUCT_NOT_ELIGIBLE, accountNo",
        "SU1, 001400000006, ACCOUNT_DORMANT, accountNo",
        "SU1, 001420000001, CURRENCY_MISMATCH, accountNo"
    })
    void theItemIsCheckedBeforeTheAccount(String suspenseId, String accountNo, ErrorCode expected, String field) {
        park("300000");
        CommandResult refused = request(suspenseId, "CREDIT_ACCOUNT", accountNo);
        assertRefused(refused, expected);
        assertThat(refused.error().field()).isEqualTo(field);
        assertThat(bank.count("approval")).isZero();
    }

    @Test
    void anAccountThatBecameUnusableLeavesItemAndRequestOpen() {
        CommandResult request = request(park("300000"), "CREDIT_ACCOUNT", RECEIVER);
        jdbc.sql("update account set restriction = 'CREDIT' where account_no = ?").param(RECEIVER).update();
        assertRefused(bank.approve(CHECKER, request), ErrorCode.ACCOUNT_RESTRICTED);
        assertThat(text("select suspense_status from v_suspense")).isEqualTo("OPEN");
        jdbc.sql("update account set restriction = 'NONE' where account_no = ?").param(RECEIVER).update();
        assertPosted(bank.approve(CHECKER, request));
    }

    /** Requests to credit and to return the same item were made while it was open. */
    @Test
    void anItemIsPaidOnceHoweverManyDecisionsArriveTogether() throws Exception {
        String suspenseId = park("300000");
        List<CommandResult> requests = IntStream.range(0, 8)
                .mapToObj(number -> number % 2 == 0 ? request(suspenseId, "RETURN", null) : request(suspenseId, "CREDIT_ACCOUNT", RECEIVER))
                .toList();
        List<CommandResult> results = Together.run(8, number -> bank.approve(CHECKER, requests.get(number)));

        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).singleElement()
                .satisfies(result -> assertThat(text("select resolution_reference from v_suspense")).isEqualTo(result.reference()));
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(7)
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.SUSPENSE_NOT_OPEN));
        bank.assertReconciled();
    }
}
