package io.nexus400.reference.parameter.update;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class ParameterUpdateIT {

    private static final String MAKER = "ADMIN01";
    private static final String CHECKER = "ADMIN02";
    private static final String VELOCITY = "risk.velocity.count";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult request(String key, String value) {
        return bank.execute(MAKER, Operation.PARAMETER_UPDATE, Map.of("key", key, "value", value, "reason", "Policy review"));
    }

    private String stored(String key) {
        return jdbc.sql("select concat_ws(' ', parameter_value, updated_by) from v_parameter where parameter_key = ?").param(key)
                .query(String.class).single();
    }

    private void closeDay() {
        jdbc.sql("update business_day set state = 'CLOSED'").update();
    }

    @Test
    void aValueAppliesOnlyAfterTheSecondAdministratorAgrees() {
        CommandResult request = request(VELOCITY, "2");
        assertThat(request.status()).isEqualTo(CommandStatus.PENDING_APPROVAL);
        assertThat(stored(VELOCITY)).isEqualTo("10");
        assertThat(jdbc.sql("select concat_ws('|', request_summary, policy_reason, origin_branch, amount) from v_approval").query(String.class)
                .single()).isEqualTo("Set risk.velocity.count to 2|ALWAYS|000");

        assertRefused(bank.approve(MAKER, request), ErrorCode.SELF_APPROVAL_FORBIDDEN);
        assertRefused(bank.approve("FINANCE01", request), ErrorCode.AUTHORITY_INSUFFICIENT);
        CommandResult approved = bank.approve(CHECKER, request);
        assertCompleted(approved);
        assertThat(approved.reference()).isNull();
        assertThat(stored(VELOCITY)).isEqualTo("2 ADMIN01");

        bank.transfer("001400000003", "001400000001", "1.00");
        assertThat(jdbc.sql("select rule_code from v_risk_flag").query(String.class).list()).containsExactly("R03_VELOCITY");
    }

    @Test
    void aRejectedValueNeverApplies() {
        CommandResult request = request(VELOCITY, "2");
        assertCompleted(bank.execute(CHECKER, Operation.REJECT, Map.of("approvalId", request.approvalId(), "reason", "Too strict")));
        assertRefused(bank.approve(CHECKER, request), ErrorCode.APPROVAL_NOT_PENDING);
        assertThat(stored(VELOCITY)).isEqualTo("10");
    }

    @Test
    void theClosedDayIsReportedBeforeKeyAndValue() {
        assertRefused(bank.execute(TELLER, Operation.PARAMETER_UPDATE, Map.of("key", "x", "value", "y", "reason", "z")), ErrorCode.FORBIDDEN);
        assertRefused(request("tax.interest.unknown", "10"), ErrorCode.VALIDATION_FAILED);
        assertThat(request("tax.interest.unknown", "10").error().field()).isEqualTo("key");
        assertThat(request(VELOCITY, "0").error().field()).isEqualTo("value");
        CommandResult waiting = request(VELOCITY, "2");
        closeDay();
        assertRefused(request("tax.interest.unknown", "10"), ErrorCode.BUSINESS_DAY_CLOSED);
        assertRefused(bank.approve(CHECKER, waiting), ErrorCode.BUSINESS_DAY_CLOSED);
        assertThat(stored(VELOCITY)).isEqualTo("10");
    }

    @ParameterizedTest
    @CsvSource({"tax.interest.ratePercent, 20.5, 20.500000", "risk.largeCash.idr, 0750000000, 750000000.00", "risk.velocity.count, 007, 7"})
    void aValueIsStoredInTheFormOfItsType(String key, String entered, String written) {
        CommandResult request = request(key, entered);
        assertThat(jdbc.sql("select request_summary from v_approval").query(String.class).single()).isEqualTo("Set " + key + " to " + written);
        assertCompleted(bank.approve(CHECKER, request));
        assertThat(stored(key)).isEqualTo(written + " ADMIN01");
    }

    /** The longest key, value and reason the contract lets through still fit the approval request. */
    @Test
    void manyLeadingZerosAreNotStored() {
        String longest = "0".repeat(139) + "5";
        CommandResult request = bank.execute(MAKER, Operation.PARAMETER_UPDATE,
                Map.of("key", "tax.interest.ratePercent", "value", longest, "reason", "r".repeat(140)));
        assertCompleted(bank.approve(CHECKER, request));
        assertThat(stored("tax.interest.ratePercent")).isEqualTo("5.000000 ADMIN01");
    }

    @Test
    void oneRequestIsAppliedOnceHoweverManyApprove() throws Exception {
        CommandResult request = request(VELOCITY, "2");
        List<CommandResult> results = Together.run(8, number -> bank.approve(CHECKER, request));
        assertThat(results).filteredOn(result -> result.status() == CommandStatus.COMPLETED).hasSize(1);
        assertThat(results).filteredOn(result -> result.status() != CommandStatus.COMPLETED)
                .allSatisfy(result -> assertRefused(result, ErrorCode.APPROVAL_NOT_PENDING));
        assertThat(stored(VELOCITY)).isEqualTo("2 ADMIN01");
    }
}
