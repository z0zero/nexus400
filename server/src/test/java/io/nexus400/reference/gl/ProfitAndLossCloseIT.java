package io.nexus400.reference.gl;

import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Operation;
import io.nexus400.reference.batch.BatchStep.Part;
import io.nexus400.reference.batch.BatchStep.Tally;
import io.nexus400.reference.savings.StepDriver;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

/** The seed holds one result position: 24932 of term deposit interest (GL 5020) at branch 001. */
@SandboxTest
@Import(StepDriver.class)
class ProfitAndLossCloseIT {

    private static final LocalDate DATE = LocalDate.of(2026, 1, 30);

    @Autowired
    private Bank bank;
    @Autowired
    private StepDriver steps;
    @Autowired
    private ProfitAndLossCloseStep close;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    /** @param lines branch, GL, currency, side and amount, separated by blanks */
    private void enter(String... lines) {
        List<Map<String, String>> entries = Stream.of(lines).map(line -> line.split(" ")).map(part ->
                Map.of("branch", part[0], "gl", part[1], "currency", part[2], "drCr", part[3], "amount", part[4])).toList();
        assertPosted(bank.approve("FINANCE02",
                bank.execute("FINANCE01", Operation.GL_JOURNAL, Map.of("narrative", "Result", "lines", entries))));
    }

    private List<String> closingLines() {
        return jdbc.sql("""
                        select branch_code || ' ' || gl_code || ' ' || currency || ' ' || dr_cr || ' ' || amount
                        from v_journal_line where txn_code = 'YEC' order by journal_no, line_no
                        """).query(String.class).list();
    }

    /** 001: a loss of 500 + 24932 = 25432. 002: a profit of 700 - 300 = 400 and one of 2.50 USD. 003: income equals expense. */
    @Test
    void theResultOfEveryBranchAndCurrencyMovesToRetainedEarnings() {
        enter("001 4010 IDR D 500", "001 2990 IDR C 500");
        enter("002 5900 IDR D 300", "002 4010 IDR C 700", "002 2990 IDR D 400");
        enter("002 4010 USD C 2.50", "002 2990 USD D 2.50");
        enter("003 5900 IDR D 800", "003 4010 IDR C 800");

        assertThat(steps.run(close, DATE)).isEqualTo(new Tally(7, 4));
        assertThat(closingLines()).containsExactly(
                "001 4010 IDR C 500.00", "001 5020 IDR C 24932.00", "001 3020 IDR D 25432.00",
                "002 4010 IDR D 700.00", "002 5900 IDR C 300.00", "002 3020 IDR C 400.00",
                "002 4010 USD D 2.50", "002 3020 USD C 2.50",
                "003 4010 IDR D 800.00", "003 5900 IDR C 800.00");
        assertThat(jdbc.sql("""
                        select gl_code from v_gl_movement where gl_code like '4%' or gl_code like '5%'
                        group by branch_code, gl_code, currency having sum(debit_total) <> sum(credit_total)
                        """).query(String.class).list()).isEmpty();
        assertThat(bank.count("year_end_close")).isEqualTo(4);
        bank.assertReconciled();
    }

    @Test
    void anInterruptedCloseContinuesWithThePositionsThatAreMissing() {
        enter("002 4010 IDR C 700", "002 2990 IDR D 700");
        steps.run(close, DATE, new Part("001", "IDR"));
        assertThat(steps.run(close, DATE)).isEqualTo(new Tally(1, 1));
        assertThat(steps.run(close, DATE)).isEqualTo(new Tally(0, 0));
        assertThat(closingLines()).containsExactly("001 5020 IDR C 24932.00", "001 3020 IDR D 24932.00",
                "002 4010 IDR D 700.00", "002 3020 IDR C 700.00");
    }
}
