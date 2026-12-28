package io.nexus400.reference;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.assertCompleted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class ReconciliationIT {

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult reconcile() {
        CommandResult result = bank.execute(OPERATOR, Operation.RECONCILE, Map.of());
        assertCompleted(result);
        return result;
    }

    private static List<String> failing(CommandResult result) {
        return result.result().required("checks").valueStream().filter(check -> "FAIL".equals(check.required("result").stringValue()))
                .map(check -> check.required("check").stringValue() + " " + check.required("difference").stringValue()).toList();
    }

    @Test
    void aDifferenceIsReportedEveryTimeAndOpensOneException() {
        jdbc.sql("update account set ledger_balance = ledger_balance + 1 where account_no = '001400000001'").update();
        assertThat(failing(reconcile())).containsExactly("SUBLEDGER 1.00");
        assertThat(failing(reconcile())).containsExactly("SUBLEDGER 1.00");
        assertThat(jdbc.sql("select exception_type || ' ' || amount from v_exception").query(String.class).list()).containsExactly("SUBLEDGER 1.00");
    }

    /** Errors with opposite signs in two groups must not hide each other. */
    @Test
    void theDifferenceAddsWhatEachGroupIsOff() {
        jdbc.sql("update account set ledger_balance = ledger_balance + 5 where account_no = '001400000001'").update();
        jdbc.sql("update account set ledger_balance = ledger_balance - 5 where account_no = '002400000001'").update();
        assertThat(failing(reconcile())).containsExactly("SUBLEDGER 10.00");
    }

    @Test
    void postingsDuringTheChecksCauseNoDifference() throws Exception {
        List<CommandResult> runs = Together.run(10, number -> Stream.generate(() -> number < 2 ? reconcile()
                : bank.transfer(number % 2 == 0 ? "001400000001" : "002400000001", number % 2 == 0 ? "003400000001" : "001400000002", "1000.00"))
                .limit(20).toList()).stream().flatMap(List::stream).toList();
        assertThat(runs).allSatisfy(result -> assertThat(result.error()).isNull());
        assertThat(jdbc.sql("select count(*) from recon_run where overall_result = 'PASS'").query(Long.class).single()).isEqualTo(40);
    }
}
