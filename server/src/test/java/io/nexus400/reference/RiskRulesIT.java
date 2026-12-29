package io.nexus400.reference;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import io.nexus400.support.Rival;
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
class RiskRulesIT {

    private static final String SAVINGS = "001400000001";
    private static final String SECOND_SAVINGS = "001400000099";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Database database;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private void lowerThreshold(String key, String value) {
        jdbc.sql("update parameter set parameter_value = ? where parameter_key = ?").params(value, key).update();
    }

    private CommandResult deposit(String accountNo, String amount) {
        return deposit(TELLER, accountNo, amount);
    }

    private CommandResult deposit(String cashier, String accountNo, String amount) {
        return bank.execute(cashier, Operation.CASH_DEPOSIT, Map.of("accountNo", accountNo, "amount", amount));
    }

    private List<String> flagged(CommandResult result) {
        assertPosted(result);
        return jdbc.sql("select rule_code from v_risk_flag where reference = ? order by rule_code").param(result.reference())
                .query(String.class).list();
    }

    @ParameterizedTest
    @CsvSource({"999999.00, 0", "1000000.00, 1"})
    void largeCashStartsAtTheThreshold(String amount, int flags) {
        lowerThreshold("risk.largeCash.idr", "1000000.00");
        assertThat(flagged(deposit(SAVINGS, amount))).hasSize(flags).allMatch("R01_LARGE_CASH"::equals);
    }

    @Test
    void depositsAndWithdrawalsAreAddedUpSeparately() {
        lowerThreshold("risk.largeCash.idr", "1000000.00");
        assertThat(flagged(deposit(SAVINGS, "600000.00"))).isEmpty();
        assertThat(flagged(bank.execute(TELLER, Operation.CASH_WITHDRAWAL, Map.of("accountNo", SAVINGS, "amount", "400000.00")))).isEmpty();
        assertThat(flagged(deposit(SAVINGS, "400000.00"))).containsExactly("R02_STRUCTURING");
    }

    /** R01 needs a journal at or above the threshold, R02 one below it. The flag of R01 waits until the threshold has moved. */
    @Test
    void allRulesJudgeAPostingByTheSameThreshold() throws Exception {
        lowerThreshold("risk.largeCash.idr", "3000000.00");
        assertThat(flagged(deposit(SAVINGS, "4000000.00"))).containsExactly("R01_LARGE_CASH");
        CommandResult second = Rival.overtakes(database.administrator(), () -> deposit(SAVINGS, "4000000.00"),
                "lock table risk_flag in share row exclusive mode",
                "update parameter set parameter_value = '5000000.00' where parameter_key = 'risk.largeCash.idr'");
        assertThat(flagged(second)).containsExactly("R01_LARGE_CASH");
    }

    @Test
    void simultaneousDepositsOfOneCustomerSeeEachOther() throws Exception {
        jdbc.sql("""
                        insert into account (account_no, cif_no, branch_code, product_code, control_gl, currency, opened_on)
                        select ?, cif_no, branch_code, product_code, control_gl, currency, opened_on from account where account_no = ?
                        """).params(SECOND_SAVINGS, SAVINGS).update();
        List<String> accounts = List.of(SAVINGS, SECOND_SAVINGS);
        lowerThreshold("risk.largeCash.idr", "1000000.00");

        List<String> cashiers = bank.openAllTills();
        List<CommandResult> results = Together.run(10,
                number -> deposit(cashiers.get(number % 4), accounts.get(number % 2), "100000.00"));
        assertThat(results.stream().flatMap(result -> flagged(result).stream())).containsExactly("R02_STRUCTURING");
    }

    @ParameterizedTest
    @CsvSource({"003400000001, 003410000001, 0", "003410000001, 003400000001, 1"})
    void largeDebitsMatterForHighRiskCustomersOnly(String from, String to, int flags) {
        lowerThreshold("risk.highRiskCif.idr", "1000000.00");
        CommandResult result = bank.execute("TELLER31", Operation.TRANSFER_INTERNAL, Bank.transferPayload(from, to, "1000000.00"));
        assertThat(flagged(result)).hasSize(flags).allMatch("R05_HIGH_RISK_CIF"::equals);
    }

    @ParameterizedTest
    @CsvSource({"2026-01-30, 1000000.00, 1", "2026-01-30, 999999.00, 0", "2026-01-29, 1000000.00, 0"})
    void onlyTheDayOfReactivationIsWatched(String reactivatedOn, String amount, int flags) {
        lowerThreshold("risk.reactivated.idr", "1000000.00");
        jdbc.sql("update account set reactivated_on = ?::date where account_no = ?").params(reactivatedOn, SAVINGS).update();
        assertThat(flagged(bank.transfer(SAVINGS, "001400000002", amount))).hasSize(flags).allMatch("R04_REACTIVATED"::equals);
    }
}
