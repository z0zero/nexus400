package io.nexus400.reference;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Rules of tills that need several sessions or people. */
@SandboxTest
class TillIT {

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private CommandResult open(String user, String amount) {
        return bank.execute(user, Operation.TILL_OPEN, Map.of("amount", amount));
    }

    private CommandResult close(String user, String counted) {
        return bank.execute(user, Operation.TILL_CLOSE, Map.of("countedAmount", counted));
    }

    private CommandResult closeFor(String supervisor, String owner, String counted) {
        return bank.execute(supervisor, Operation.TILL_CLOSE, Map.of("countedAmount", counted, "tellerId", owner));
    }

    private String closedBy(String owner) {
        return jdbc.sql("select closed_by from v_till where user_id = ? and till_status = 'CLOSED' order by closed_at desc limit 1").param(owner)
                .query(String.class).single();
    }

    @Test
    void severalSmallDifferencesOfADayNeedApprovalTogether() {
        assertPosted(close(TELLER, "99940000.00"));
        assertPosted(open(TELLER, "1000000.00"));
        CommandResult second = close(TELLER, "1050000.00");
        assertThat(second.status()).as("%s", second).isEqualTo(CommandStatus.PENDING_APPROVAL);
        assertThat(jdbc.sql("select policy_reason || ' ' || amount from v_approval").query(String.class).single())
                .isEqualTo("TILL_DIFFERENCE 50000.00");
        assertPosted(bank.approve(HEAD_TELLER, second));
        assertThat(closedBy(TELLER)).isEqualTo(TELLER);

        assertPosted(open(TELLER, "1000000.00"));
        assertPosted(close(TELLER, "1000000.00"));
        bank.assertReconciled();
    }

    @Test
    void aSupervisorClosesForAColleagueButTheOwnerCannotDecide() {
        assertPosted(open(HEAD_TELLER, "1000000.00"));
        assertRefused(closeFor(TELLER, HEAD_TELLER, "1000000.00"), ErrorCode.FORBIDDEN);
        CommandResult request = closeFor("HEADTLR02", HEAD_TELLER, "999000.00");
        assertRefused(bank.approve(HEAD_TELLER, request), ErrorCode.SELF_APPROVAL_FORBIDDEN);
        assertRefused(bank.approve("HEADTLR02", request), ErrorCode.SELF_APPROVAL_FORBIDDEN);
        assertPosted(bank.approve("BRMGR01", request));
        assertThat(closedBy(HEAD_TELLER)).isEqualTo("HEADTLR02");

        assertPosted(closeFor(HEAD_TELLER, TELLER, "100000000.00"));
        assertThat(closedBy(TELLER)).isEqualTo(HEAD_TELLER);
    }

    @Test
    void anApprovalBelongsToTheSessionItWasRequestedIn() {
        CommandResult deposit = bank.execute(TELLER, Operation.CASH_DEPOSIT, Map.of("accountNo", "001400000001", "amount", "60000000.00"));
        assertPosted(close(TELLER, "100000000.00"));
        assertPosted(open(TELLER, "1000000.00"));
        assertRefused(bank.approve(HEAD_TELLER, deposit), ErrorCode.TILL_NOT_OPEN);
        bank.assertReconciled();
    }

    @Test
    void theVaultLimitsWhatTillsTakeTogether() throws Exception {
        BigDecimal vault = jdbc.sql("""
                        select sum(case dr_cr when 'D' then amount else -amount end) from journal_line
                        where gl_code = '1010' and branch_code = '001' and currency = 'IDR'
                        """).query(BigDecimal.class).single();
        String half = vault.divide(BigDecimal.TWO).add(BigDecimal.ONE).setScale(0, RoundingMode.UP).toPlainString();
        List<CommandResult> requests = List.of(open("TELLER02", half), open("HEADTLR02", half));
        List<CommandResult> results = Together.run(2, number -> bank.approve("BRMGR01", requests.get(number)));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(1);
        assertThat(results.stream().filter(result -> result.error() != null)).singleElement()
                .satisfies(result -> assertRefused(result, ErrorCode.VAULT_INSUFFICIENT_CASH));
        bank.assertReconciled();
    }

    @Test
    void aUserOpensOneTillHoweverManyRequestsArriveTogether() throws Exception {
        List<CommandResult> results = Together.run(8, number -> open("TELLER02", "1000000.00"));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(1);
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(7)
                .allSatisfy(result -> assertRefused(result, ErrorCode.TILL_ALREADY_OPEN));
        assertThatThrownBy(() -> jdbc.sql("""
                        insert into till (user_id, branch_code, business_date, currency, opening_amount)
                        values ('TELLER02', '001', '2026-01-30', 'IDR', 1)
                        """).update()).isInstanceOf(DuplicateKeyException.class);
    }
}
