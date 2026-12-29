package io.nexus400.parity;

import static io.nexus400.parity.StateReader.decimal;
import static java.util.stream.Collectors.groupingBy;
import static java.util.stream.Collectors.mapping;
import static java.util.stream.Collectors.toList;

import io.nexus400.parity.NormalisedState.Loan;
import io.nexus400.parity.NormalisedState.TermDeposit;
import io.nexus400.sandbox.CoreSeed;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Term deposits and loans that are new or no longer equal to the seed. */
final class SeedDifferences {

    private record StoredLoan(String accountNo, String status, BigDecimal payment) {
    }

    private record StoredInstalment(String accountNo, int instalmentNo, String status, LocalDate dueDate, BigDecimal principal,
            BigDecimal interest) {
        String text() {
            return String.join(":", String.valueOf(instalmentNo), status, dueDate.toString(), decimal(principal), decimal(interest));
        }
    }

    private final List<TermDeposit> seededDeposits;
    private final List<Loan> seededLoans;

    SeedDifferences() {
        CoreSeed seed = CoreSeed.load();
        this.seededDeposits = seed.termDeposits().stream()
                .map(deposit -> deposit(deposit.accountNo(), deposit.status(), deposit.principal(), deposit.rate(), deposit.startDate(),
                        deposit.maturityDate(), deposit.instruction()))
                .toList();
        this.seededLoans = seed.loans().stream()
                .map(loan -> new Loan(loan.accountNo(), loan.status(), decimal(loan.payment()), loan.instalments().stream()
                        .map(instalment -> new StoredInstalment(loan.accountNo(), instalment.number(), instalment.status(),
                                instalment.dueDate(), instalment.principal(), instalment.interest()).text())
                        .toList()))
                .toList();
    }

    List<TermDeposit> termDeposits(JdbcClient jdbc) {
        return jdbc.sql("""
                        select account_no, td_status, principal, rate, start_date, maturity_date, instruction
                        from v_term_deposit order by account_no
                        """)
                .query((row, number) -> deposit(row.getString("account_no"), row.getString("td_status"), row.getBigDecimal("principal"),
                        row.getBigDecimal("rate"), row.getObject("start_date", LocalDate.class),
                        row.getObject("maturity_date", LocalDate.class), row.getString("instruction")))
                .stream()
                .filter(deposit -> !seededDeposits.contains(deposit))
                .toList();
    }

    private static TermDeposit deposit(String accountNo, String status, BigDecimal principal, BigDecimal rate, LocalDate start,
            LocalDate maturity, String instruction) {
        return new TermDeposit(accountNo, status, decimal(principal), decimal(rate), start.toString(), maturity.toString(), instruction);
    }

    List<Loan> loans(JdbcClient jdbc) {
        Map<String, List<String>> instalments = jdbc.sql("""
                        select account_no, instalment_no, instalment_status as status, due_date, principal, interest
                        from v_loan_instalment order by account_no, instalment_no
                        """)
                .query(StoredInstalment.class)
                .stream()
                .collect(groupingBy(StoredInstalment::accountNo, mapping(StoredInstalment::text, toList())));
        return jdbc.sql("select account_no, loan_status as status, payment from v_loan order by account_no")
                .query(StoredLoan.class)
                .stream()
                .map(loan -> new Loan(loan.accountNo(), loan.status(), decimal(loan.payment()),
                        instalments.getOrDefault(loan.accountNo(), List.of())))
                .filter(loan -> !seededLoans.contains(loan))
                .toList();
    }
}
