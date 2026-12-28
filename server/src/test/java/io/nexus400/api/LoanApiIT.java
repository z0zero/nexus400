package io.nexus400.api;

import static io.nexus400.support.Bank.HEAD_TELLER;
import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.reference.batch.EmptySteps;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
@Import(EmptySteps.class)
class LoanApiIT {

    private static final String LOAN = "001700000001";
    private static final String GIRO = "001410000001";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;
    @Autowired
    private SandboxControl sandbox;
    @Autowired
    private JdbcClient jdbc;

    @BeforeEach
    void reset() {
        sandbox.reset(new SeedOverrides(LocalDate.of(2026, 2, 2), true));
    }

    /** The first instalment was due on 2 February, recognised on the 3rd and could not be collected then. */
    private void openTheDayAfterAMissedInstalment() {
        jdbc.sql("update account set restriction = 'DEBIT' where account_no = '001400000002'").update();
        for (List<String> batch : List.of(List.of("EOD", "2026-02-02"), List.of("SOD", "2026-02-03"), List.of("EOD", "2026-02-03"),
                List.of("SOD", "2026-02-04"))) {
            assertCompleted(bank.execute(OPERATOR, Operation.BATCH_RUN, Map.of("kind", batch.get(0), "businessDate", batch.get(1))));
        }
    }

    private String lend(String principal) {
        CommandResult granted = bank.approve("BRMGR31", bank.execute("LOANOFC31", Operation.LOAN_ORIGINATE, Map.of("cifNo", "0030000001",
                "productCode", "LN-ANN", "principal", principal, "termMonths", 12, "settlementAccountNo", "003410000001")));
        assertPosted(granted);
        return granted.result().required("accountNo").stringValue();
    }

    @Test
    void loansAreListedByAccountNumber() {
        String other = lend("50000000.00");
        Api.Answer loans = api.get(TELLER, "/api/v1/loans").expect(200);
        assertThat(loans.body().required("items").valueStream().map(item -> item.required("accountNo").stringValue()))
                .containsExactly(LOAN, other);
        assertThat(loans.text("/items/0/payment")).isEqualTo("1066185.00");
        assertThat(loans.body().at("/items/0/oldestDueDate").isNull()).isTrue();
        api.get("CSR01", "/api/v1/loans").expectError(403, "FORBIDDEN");
    }

    /** The quote is a promise: whoever pays off the loan on the same business date is charged exactly this. */
    @Test
    void theQuoteIsWhatAPayoffCosts() {
        openTheDayAfterAMissedInstalment();
        Api.Answer loan = api.get(TELLER, "/api/v1/loans/{accountNo}", LOAN).expect(200);
        assertThat(loan.body().required("dueCount").intValue()).isEqualTo(1);
        assertThat(loan.text("/oldestDueDate")).isEqualTo("2026-02-02");
        assertThat(loan.body().required("instalments")).hasSize(12);
        assertThat(loan.text("/instalments/0/status")).isEqualTo("DUE");
        assertThat(loan.text("/payoffQuote/businessDate")).isEqualTo("2026-02-04");
        assertThat(loan.text("/payoffQuote/principal")).isEqualTo("12000000.00");
        assertThat(loan.text("/payoffQuote/interestDue")).isEqualTo("120000.00");
        assertThat(loan.text("/payoffQuote/accruedInterest")).isEqualTo("7268.00");
        assertThat(loan.text("/payoffQuote/penalty")).isEqualTo("146.00");
        assertThat(loan.text("/payoffQuote/total")).isEqualTo("12127414.00");

        CommandResult paid = bank.execute(TELLER, Operation.LOAN_PAYOFF, Map.of("loanAccountNo", LOAN, "fromAccountNo", GIRO));
        assertPosted(paid);
        assertThat(bank.ledger(GIRO)).isEqualTo("17172586.00");
        Api.Answer closed = api.get(TELLER, "/api/v1/loans/{accountNo}", LOAN).expect(200);
        assertThat(closed.text("/status")).isEqualTo("PAID_OFF");
        assertThat(closed.body().required("payoffQuote").isNull()).isTrue();
        assertThat(closed.text("/instalments/0/paidReference")).isEqualTo(paid.reference());
        assertThat(closed.text("/instalments/1/status")).isEqualTo("CANCELLED");
    }

    @Test
    void anAccountOfAnotherKindIsNotALoan() {
        api.get(TELLER, "/api/v1/loans/{accountNo}", "001400000001").expectError(404, "ACCOUNT_NOT_FOUND");
    }

    @Test
    void thePortfolioReportSortsLoansByDelay() {
        lend("50000000.00");
        openTheDayAfterAMissedInstalment();
        Api.Answer bankWide = api.get(HEAD_TELLER, "/api/v1/reports/loan-portfolio").expect(200);
        assertThat(bankWide.text("/buckets/0/outstanding")).isEqualTo("50000000.00");
        assertThat(bankWide.text("/buckets/0/dueAmount")).isEqualTo("0.00");
        assertThat(bankWide.text("/buckets/1/outstanding")).isEqualTo("12000000.00");
        assertThat(bankWide.text("/buckets/1/dueAmount")).isEqualTo("1066185.00");
        assertThat(bankWide.body().required("branches").valueStream().map(line -> line.required("branch").stringValue() + " "
                + line.required("outstanding").stringValue())).containsExactly("001 12000000.00", "003 50000000.00");
        assertThat(bankWide.text("/totalOutstanding")).isEqualTo("62000000.00");

        Api.Answer branch = api.get(HEAD_TELLER, "/api/v1/reports/loan-portfolio", request -> request.param("branch", "003")).expect(200);
        assertThat(branch.body().required("totalCount").intValue()).isEqualTo(1);
        assertThat(branch.body().required("branches")).hasSize(1);
        assertThat(api.get(HEAD_TELLER, "/api/v1/reports/loan-portfolio", request -> request.param("branch", "3"))
                .expectError(400, "VALIDATION_FAILED").text("/error/field")).isEqualTo("branch");
        api.get(TELLER, "/api/v1/reports/loan-portfolio").expectError(403, "FORBIDDEN");
    }
}
