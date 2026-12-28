package io.nexus400.reference.risk;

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
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class RiskDispositionIT {

    private static final String BACK_OFFICE = "BACKOFC01";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    private String flagId;

    /** A high-risk customer of branch 003 pays exactly the threshold. */
    @BeforeEach
    void raiseAFlag() {
        bank.reset();
        CommandResult payment = bank.execute("HEADTLR31", Operation.TRANSFER_INTERNAL,
                Bank.transferPayload("003410000001", "003400000001", "100000000.00"));
        flagId = payment.result().required("riskFlags").get(0).stringValue();
    }

    private CommandResult dispose(String user, String id, String disposition) {
        return bank.execute(user, Operation.RISK_DISPOSITION, Map.of("flagId", id, "disposition", disposition, "note", "Reviewed"));
    }

    private String stored() {
        return jdbc.sql("""
                        select concat_ws(' ', flag_status, disposed_by, disposition_note, disposed_at >= created_at)
                        from v_risk_flag where flag_id = ?
                        """).param(flagId).query(String.class).single();
    }

    @ParameterizedTest
    @ValueSource(strings = {"CLEARED", "ESCALATED"})
    void aDecisionNamesPersonNoteAndTimeAndIsFinal(String disposition) {
        assertCompleted(dispose(BACK_OFFICE, flagId, disposition));
        assertThat(stored()).isEqualTo(disposition + " BACKOFC01 Reviewed t");
        assertRefused(dispose("BACKOFC02", flagId, "CLEARED"), ErrorCode.RISK_FLAG_NOT_OPEN);
        assertThat(stored()).isEqualTo(disposition + " BACKOFC01 Reviewed t");
        bank.assertReconciled();
    }

    @Test
    void checksRunInTheOrderOfTheContract() {
        assertRefused(dispose(TELLER, "RF999999", "OPEN"), ErrorCode.FORBIDDEN);
        assertRefused(dispose(BACK_OFFICE, "RF999999", "OPEN"), ErrorCode.VALIDATION_FAILED);
        assertRefused(dispose(BACK_OFFICE, "RF999999", "CLEARED"), ErrorCode.RISK_FLAG_NOT_OPEN);
        assertThat(stored()).isEqualTo("OPEN");
    }

    @Test
    void reviewGoesOnAfterTheDayIsClosed() {
        jdbc.sql("update business_day set state = 'CLOSED'").update();
        assertCompleted(dispose(BACK_OFFICE, flagId, "ESCALATED"));
    }

    @Test
    void ofManyPeopleAtOnceOneDecides() throws Exception {
        List<CommandResult> results = Together.run(16, number -> dispose(number % 2 == 0 ? BACK_OFFICE : "BACKOFC02", flagId,
                number % 2 == 0 ? "CLEARED" : "ESCALATED"));
        assertThat(results).filteredOn(result -> result.status() == CommandStatus.COMPLETED).hasSize(1);
        assertThat(results).filteredOn(result -> result.status() != CommandStatus.COMPLETED).hasSize(15)
                .allSatisfy(result -> assertRefused(result, ErrorCode.RISK_FLAG_NOT_OPEN));
    }
}
