package io.nexus400.api.recon;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

@SandboxTest
class ReconApiIT {

    private static final String RUNS = "/api/v1/recon/runs";
    private static final String EXCEPTIONS = "/api/v1/recon/exceptions";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult closeTill(String user, String counted) {
        CommandResult closed = bank.execute(user, Operation.TILL_CLOSE, Map.of("countedAmount", counted));
        assertPosted(closed);
        return closed;
    }

    private static String exceptionOf(CommandResult closed) {
        return closed.result().required("exceptionId").stringValue();
    }

    private List<String> withStatus(String status) {
        return Items.of(api.get(OPERATOR, EXCEPTIONS, request -> request.param("status", status)).expect(200), "exceptionId");
    }

    @Test
    void runsCarryTheirChecksInOrder() {
        assertThat(api.get(OPERATOR, RUNS).expect(200).body().required("items")).isEmpty();
        assertCompleted(bank.execute(OPERATOR, Operation.RECONCILE, Map.of()));
        assertCompleted(bank.execute("BACKOFC01", Operation.RECONCILE, Map.of()));
        Api.Answer runs = api.get(OPERATOR, RUNS).expect(200);
        assertThat(Items.of(runs, "triggeredBy")).containsExactly("BACKOFC01", OPERATOR);
        assertThat(Items.of(runs, "result")).containsOnly("PASS");
        assertThat(runs.body().required("items")).allSatisfy(run -> assertThat(run.required("checks").valueStream()
                .map(check -> check.required("checkNo").intValue() + " " + check.required("check").stringValue()))
                .containsExactly("1 TRIAL_BALANCE", "2 INTERBRANCH", "3 SUBLEDGER", "4 TILL", "5 INTEREST_PAYABLE", "6 LOAN_INTEREST",
                        "7 CLEARING", "8 SUSPENSE"));
        Api.Answer older = api.get(OPERATOR, RUNS, request -> request.param("size", "1").param("page", "1")).expect(200);
        assertThat(Items.of(older, "triggeredBy")).containsExactly(OPERATOR);
        assertThat(older.body().at("/items/0/checks")).hasSize(8);
    }

    @Test
    void exceptionsAreListedByStatus() {
        CommandResult first = closeTill(TELLER, "99950000.00");
        String resolved = exceptionOf(first);
        assertPosted(bank.execute("TELLER02", Operation.TILL_OPEN, Map.of("amount", "20000000.00")));
        CommandResult second = closeTill("TELLER02", "19999000.00");
        String open = exceptionOf(second);
        assertCompleted(bank.execute("BACKOFC01", Operation.EXCEPTION_RESOLVE, Map.of("exceptionId", resolved, "note", "Written off")));

        Api.Answer all = api.get(OPERATOR, EXCEPTIONS).expect(200);
        assertThat(Items.of(all, "exceptionId")).containsExactly(open, resolved);
        assertThat(Items.of(all, "type")).containsOnly("CASH_DIFFERENCE");
        assertThat(Items.of(all, "amount")).containsExactly("1000.00", "50000.00");
        assertThat(Items.of(all, "sourceRef")).as("the journal that posted the difference")
                .containsExactly(second.reference(), first.reference());
        assertThat(all.text("/items/1/resolvedBy")).isEqualTo("BACKOFC01");
        assertThat(all.text("/items/1/resolutionNote")).isEqualTo("Written off");
        assertThat(withStatus("OPEN")).containsExactly(open);
        assertThat(withStatus("RESOLVED")).containsExactly(resolved);
        assertThat(api.get(OPERATOR, EXCEPTIONS, request -> request.param("status", "CLOSED")).expectError(400, "VALIDATION_FAILED")
                .text("/error/field")).isEqualTo("status");
    }

    @Test
    void findingsAreForControl() {
        api.get(TELLER, RUNS).expectError(403, "FORBIDDEN");
        api.get(TELLER, EXCEPTIONS).expectError(403, "FORBIDDEN");
    }
}
