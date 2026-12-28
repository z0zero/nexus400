package io.nexus400.reference.recon;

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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class ExceptionResolveIT {

    private static final String BACK_OFFICE = "BACKOFC01";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    private String exceptionId;

    /** A drawer that is 50000 short opens the exception the tests work on. */
    @BeforeEach
    void openAnException() {
        bank.reset();
        exceptionId = bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "99950000.00")).result().required("exceptionId")
                .stringValue();
    }

    private CommandResult resolve(String user, String id, String note) {
        return bank.execute(user, Operation.EXCEPTION_RESOLVE, Map.of("exceptionId", id, "note", note));
    }

    private String stored() {
        return jdbc.sql("""
                        select concat_ws(' ', exception_status, resolved_by, resolution_note, resolved_at >= opened_at)
                        from v_exception where exception_id = ?
                        """).param(exceptionId).query(String.class).single();
    }

    @Test
    void aResolvedExceptionNamesPersonNoteAndTime() {
        long journals = bank.count("journal");
        CommandResult result = resolve(BACK_OFFICE, exceptionId, "Shortage confirmed");
        assertCompleted(result);
        assertThat(result.reference()).isNull();
        assertThat(stored()).isEqualTo("RESOLVED BACKOFC01 Shortage confirmed t");
        assertThat(bank.count("journal")).isEqualTo(journals);
        bank.assertReconciled();
    }

    @Test
    void onlyOpenItemsAreResolvedAndTheFirstDecisionStays() {
        assertRefused(resolve(TELLER, exceptionId, "Not my task"), ErrorCode.FORBIDDEN);
        assertRefused(resolve(BACK_OFFICE, "EX999999", "Unknown"), ErrorCode.EXCEPTION_NOT_OPEN);
        assertThat(stored()).isEqualTo("OPEN");
        assertCompleted(resolve(BACK_OFFICE, exceptionId, "First"));
        assertRefused(resolve("BACKOFC02", exceptionId, "Second"), ErrorCode.EXCEPTION_NOT_OPEN);
        assertThat(stored()).isEqualTo("RESOLVED BACKOFC01 First t");
    }

    @Test
    void clarificationGoesOnAfterTheDayIsClosed() {
        jdbc.sql("update business_day set state = 'CLOSED'").update();
        assertCompleted(resolve(BACK_OFFICE, exceptionId, "Found in the evening"));
    }

    @Test
    void aRepeatedRequestGetsTheStoredResult() {
        String key = Bank.newKey();
        Map<String, String> payload = Map.of("exceptionId", exceptionId, "note", "Shortage confirmed");
        assertCompleted(bank.execute(BACK_OFFICE, Operation.EXCEPTION_RESOLVE, key, payload));
        CommandResult replay = bank.execute(BACK_OFFICE, Operation.EXCEPTION_RESOLVE, key, payload);
        assertCompleted(replay);
        assertThat(replay.replayed()).isTrue();
    }

    @Test
    void ofManyPeopleAtOnceOneResolvesTheItem() throws Exception {
        List<CommandResult> results = Together.run(16, number -> resolve(number % 2 == 0 ? BACK_OFFICE : "BACKOFC02", exceptionId, "Checked"));
        assertThat(results).filteredOn(result -> result.status() == CommandStatus.COMPLETED).hasSize(1);
        assertThat(results).filteredOn(result -> result.status() != CommandStatus.COMPLETED).hasSize(15)
                .allSatisfy(result -> assertRefused(result, ErrorCode.EXCEPTION_NOT_OPEN));
    }
}
