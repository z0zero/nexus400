package io.nexus400.reference.gl;

import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.CommandStatus;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import io.nexus400.support.Together;
import java.math.BigDecimal;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
class GlJournalIT {

    private static final String VALID = "001 5900 IDR D 1000";

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    /** @param lines branch, GL, currency, side and amount, separated by blanks */
    private CommandResult enter(String... lines) {
        List<Map<String, String>> entries = Stream.of(lines).map(line -> line.split(" ")).map(part ->
                Map.of("branch", part[0], "gl", part[1], "currency", part[2], "drCr", part[3], "amount", part[4])).toList();
        return bank.execute("FINANCE01", Operation.GL_JOURNAL, Map.of("narrative", "Rent of January", "lines", entries));
    }

    private BigDecimal balance(String branch, String gl, String currency) {
        return jdbc.sql("""
                        select coalesce(sum(debit_total - credit_total), 0) from v_gl_movement
                        where branch_code = ? and gl_code = ? and currency = ?
                        """).params(branch, gl, currency).query(BigDecimal.class).single();
    }

    @Test
    void anApprovedEntryPostsItsLinesAsEnteredAndBalancesEveryBranch() {
        CommandResult request = enter("002 5900 IDR D 700", "003 5900 IDR D 300", "002 1130 IDR C 1000");
        assertThat(jdbc.sql("select origin_branch || ' ' || request_summary from v_approval where approval_id = ? and amount is null")
                .param(request.approvalId()).query(String.class).single())
                .isEqualTo("000 Manual journal of 3 lines: Rent of January");
        CommandResult posted = bank.approve("FINANCE02", request);
        assertPosted(posted);
        assertThat(jdbc.sql("""
                        select branch_code || ' ' || gl_code || ' ' || dr_cr || ' ' || amount
                        from v_journal_line where reference = ? order by line_no
                        """).param(posted.reference()).query(String.class).list())
                .containsExactly("002 5900 D 700.00", "003 5900 D 300.00", "000 1130 C 1000.00",
                        "000 1900 D 1000.00", "002 1900 C 700.00", "003 1900 C 300.00");
        assertThat(jdbc.sql("""
                        select txn_code || ' ' || origin_branch || ' ' || maker || ' ' || checker || ' ' || narrative
                        from v_journal where reference = ?
                        """).param(posted.reference()).query(String.class).single())
                .isEqualTo("GLJ 000 FINANCE01 FINANCE02 Rent of January");
        bank.assertReconciled();
    }

    /** The first line is right. The second one fails its check and the ones after it. */
    @ParameterizedTest
    @CsvSource({
        "009 1010 XXX C 1.5, VALIDATION_FAILED, lines[1].branch",
        "001 2010 XXX C 1.5, VALIDATION_FAILED, lines[1].currency",
        "001 2010 IDR C 1.5, GL_ACCOUNT_INVALID, lines[1].gl",
        "001 9999 IDR C 1.5, GL_ACCOUNT_INVALID, lines[1].gl",
        "001 1010 USD C 1000, UNBALANCED_JOURNAL, lines",
        "001 1010 IDR C 9999999999.5, UNBALANCED_JOURNAL, lines"
    })
    void checksRunInTheOrderOfTheContract(String second, ErrorCode code, String field) {
        CommandResult refused = enter(VALID, second);
        assertRefused(refused, code);
        assertThat(refused.error().field()).isEqualTo(field);
        assertThat(refused.status()).isEqualTo(CommandStatus.REJECTED);
    }

    @Test
    void aCheckLooksAtAllLinesBeforeTheNextOneStarts() {
        assertRefused(enter("001 2010 IDR D 1", "009 5900 IDR C 1"), ErrorCode.VALIDATION_FAILED);
        CommandResult refused = enter("001 5900 IDR D 9999999999.5", "001 1010 IDR C 9999999999.5");
        assertRefused(refused, ErrorCode.AMOUNT_SCALE);
        assertThat(refused.error().field()).isEqualTo("lines[0].amount");
    }

    @Test
    void anEntryHasTwoToFiveHundredLines() {
        assertRefused(enter(VALID), ErrorCode.VALIDATION_FAILED);
        List<String> pairs = Collections.nCopies(251, List.of("001 5900 IDR D 1", "001 2990 IDR C 1")).stream().flatMap(List::stream).toList();
        assertRefused(enter(pairs.toArray(String[]::new)), ErrorCode.VALIDATION_FAILED);
        assertPosted(bank.approve("FINANCE02", enter(pairs.subList(0, 500).toArray(String[]::new))));
        assertThat(balance("001", "5900", "IDR")).isEqualTo("250.00");
        bank.assertReconciled();
    }

    /** The vault of 001 holds 1910000000, which pays four entries of 400000000 and no fifth. */
    @Test
    void entriesApprovedTogetherCannotTakeMoreThanTheVaultHolds() throws Exception {
        List<CommandResult> requests = Stream.generate(() -> enter("001 2990 IDR D 400000000", "001 1010 IDR C 400000000")).limit(12).toList();
        List<CommandResult> results = Together.run(12, number -> bank.approve("FINANCE02", requests.get(number)));
        assertThat(results.stream().filter(result -> result.status() == CommandStatus.POSTED)).hasSize(4);
        assertThat(results.stream().filter(result -> result.error() != null)).hasSize(8)
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.VAULT_INSUFFICIENT_CASH));
        assertThat(balance("001", "1010", "IDR")).isEqualTo("310000000.00");
        bank.assertReconciled();
    }

    /** Of 1910000000 the vault can pay either one entry of 1900000000 or three tills of 20000000, never an entry and a till. */
    @Test
    void entriesAndTillsCompeteForTheSameCash() throws Exception {
        List<String> cashiers = List.of("TELLER02", "HEADTLR01", "HEADTLR02");
        List<CommandResult> requests = Stream.generate(() -> enter("001 2990 IDR D 1900000000", "001 1010 IDR C 1900000000")).limit(9).toList();
        List<CommandResult> results = Together.run(12, number -> number < 9 ? bank.approve("FINANCE02", requests.get(number))
                : bank.execute(cashiers.get(number - 9), Operation.TILL_OPEN, Map.of("amount", "20000000")));
        assertThat(results.stream().filter(result -> result.error() != null))
                .allSatisfy(result -> assertThat(result.error().code()).isEqualTo(ErrorCode.VAULT_INSUFFICIENT_CASH));
        assertThat(balance("001", "1010", "IDR").toPlainString()).isIn("10000000.00", "1850000000.00");
        bank.assertReconciled();
    }

    @Test
    void aRejectedEntryLeavesNoTrace() {
        long journals = bank.count("journal");
        CommandResult request = enter(VALID, "001 2990 IDR C 1000");
        assertCompleted(bank.execute("FINANCE02", Operation.REJECT, Map.of("approvalId", request.approvalId(), "reason", "No document")));
        assertThat(bank.count("journal")).isEqualTo(journals);
    }
}
