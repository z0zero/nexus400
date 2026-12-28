package io.nexus400.support;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.BankingEngine;
import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandRequest;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.identity.StaffDirectory;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.json.JsonMapper;

/** Short forms for driving the engine and looking at the database behind it. */
@TestComponent
public class Bank {

    public static final String TELLER = "TELLER01";
    public static final String HEAD_TELLER = "HEADTLR01";
    public static final String OPERATOR = "OPER01";

    private final BankingEngine engine;
    private final StaffDirectory staff;
    private final SandboxControl sandbox;
    private final JdbcClient jdbc;
    private final JsonMapper mapper;

    Bank(BankingEngine engine, StaffDirectory staff, SandboxControl sandbox, JdbcClient jdbc, JsonMapper mapper) {
        this.engine = engine;
        this.staff = staff;
        this.sandbox = sandbox;
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    public void reset() {
        sandbox.reset(SeedOverrides.NONE);
    }

    public static String newKey() {
        return "test-" + UUID.randomUUID();
    }

    public CommandResult execute(String user, Operation operation, Map<String, ?> payload) {
        return execute(user, operation, newKey(), payload);
    }

    public CommandResult execute(String user, Operation operation, String requestKey, Map<String, ?> payload) {
        return engine.execute(new CommandRequest(operation, Channel.TELLER, staff.find(user).orElseThrow().user(), requestKey,
                mapper.valueToTree(payload), "test"));
    }

    /**
     * Opens a till for everybody at branch 001 who may handle cash and returns them. A test that wants postings to meet at the
     * account has to use several cashiers, because one till is a queue of its own.
     */
    public List<String> openAllTills() {
        List.of("TELLER02", HEAD_TELLER, "HEADTLR02")
                .forEach(user -> assertPosted(execute(user, Operation.TILL_OPEN, Map.of("amount", "20000000.00"))));
        return List.of(TELLER, "TELLER02", HEAD_TELLER, "HEADTLR02");
    }

    public CommandResult approve(String checker, CommandResult request) {
        assertThat(request.status()).as("%s", request).isEqualTo(CommandStatus.PENDING_APPROVAL);
        return execute(checker, Operation.APPROVE, Map.of("approvalId", request.approvalId()));
    }

    public CommandResult transfer(String from, String to, String amount) {
        return execute(TELLER, Operation.TRANSFER_INTERNAL, transferPayload(from, to, amount));
    }

    public static Map<String, String> transferPayload(String from, String to, String amount) {
        return Map.of("fromAccountNo", from, "toAccountNo", to, "amount", amount);
    }

    public BigDecimal ledger(String accountNo) {
        return jdbc.sql("select ledger_balance from account where account_no = ?").param(accountNo).query(BigDecimal.class).single();
    }

    public long count(String table) {
        return jdbc.sql("select count(*) from " + table).query(Long.class).single();
    }

    public static void assertPosted(CommandResult result) {
        assertThat(result.error()).isNull();
        assertThat(result.status()).isEqualTo(CommandStatus.POSTED);
        assertThat(result.reference()).startsWith("NX");
    }

    public static void assertCompleted(CommandResult result) {
        assertThat(result.status()).as("%s", result).isEqualTo(CommandStatus.COMPLETED);
    }

    public static void assertRefused(CommandResult result, ErrorCode code) {
        assertThat(result.error()).as("%s", result).isNotNull();
        assertThat(result.error().code()).isEqualTo(code);
        assertThat(result.reference()).isNull();
    }

    /** Runs the reconciliation and requires every check to pass. */
    public void assertReconciled() {
        CommandResult result = execute(OPERATOR, Operation.RECONCILE, Map.of());
        assertThat(result.status()).as("%s", result).isEqualTo(CommandStatus.COMPLETED);
        assertThat(result.result().required("checks")).hasSize(8)
                .allSatisfy(check -> assertThat(check.required("result").stringValue()).as("%s", check).isEqualTo("PASS"));
    }

    /** Sends a command the way the adapters of the service channels do. */
    public CommandResult executeOn(Channel channel, Operation operation, String requestKey, Map<String, ?> payload) {
        return engine.execute(new CommandRequest(operation, channel, staff.find("SVCCHNL").orElseThrow().user(), requestKey,
                mapper.valueToTree(payload), "test"));
    }
}
