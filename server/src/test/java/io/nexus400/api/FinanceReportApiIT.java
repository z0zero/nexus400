package io.nexus400.api;

import static io.nexus400.support.Bank.assertPosted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Operation;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepDriver;
import io.nexus400.reference.batch.StepName;
import io.nexus400.support.Api;
import io.nexus400.support.Api.Answer;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;

/** The seed holds one result position: 24932 of term deposit interest, posted on 2026-01-29 at branch 001. */
@SandboxTest
@Import(StepDriver.class)
class FinanceReportApiIT {

    private static final String BALANCE_SHEET = "/api/v1/reports/balance-sheet";
    private static final String INCOME_STATEMENT = "/api/v1/reports/income-statement";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;
    @Autowired
    private StepDriver driver;
    @Autowired
    private List<BatchStep> steps;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private Answer get(String path, String... parameters) {
        return api.get("FINANCE01", path, request -> {
            for (int index = 0; index < parameters.length; index += 2) {
                request.param(parameters[index], parameters[index + 1]);
            }
            return request;
        });
    }

    private static List<String> rows(Answer answer, String pointer, String... fields) {
        return Items.rows(answer.expect(200).body().at(pointer), fields);
    }

    /** 001 earns 700 in fees and spends 300, on top of the 24932 of the seed. */
    private void enterFeesAndExpenses() {
        assertPosted(bank.approve("FINANCE02", bank.execute("FINANCE01", Operation.GL_JOURNAL, Map.of("narrative", "Result", "lines", List.of(
                Map.of("branch", "001", "gl", "4010", "currency", "IDR", "drCr", "C", "amount", "700"),
                Map.of("branch", "001", "gl", "5900", "currency", "IDR", "drCr", "D", "amount", "300"),
                Map.of("branch", "001", "gl", "2990", "currency", "IDR", "drCr", "D", "amount", "400"))))));
    }

    private void closeTheYear() {
        BatchStep close = steps.stream().filter(step -> step.name() == StepName.PL_CLOSE).findFirst().orElseThrow();
        driver.run(close, LocalDate.of(2026, 1, 30));
    }

    @Test
    void theBalanceSheetOfTheSeededBank() {
        Answer answer = get(BALANCE_SHEET);
        assertThat(rows(answer, "/sections", "currency", "totalAssets", "totalLiabilities", "currentResult", "totalEquity", "difference"))
                .containsExactly("IDR 101522000000.00 946874932.00 -24932.00 100575125068.00 0.00", "EUR 300.00 300.00 0.00 0.00 0.00",
                        "SGD 500.00 500.00 0.00 0.00 0.00", "USD 6000.00 6000.00 0.00 0.00 0.00");
        assertThat(rows(answer, "/sections/0/assets", "gl", "amount")).containsExactly("1010 8410000000.00", "1020 100000000.00",
                "1030 2000000000.00", "1110 20000000000.00", "1120 20000000000.00", "1130 50000000000.00", "1140 1000000000.00",
                "1200 12000000.00");
        assertThat(rows(answer, "/sections/0/liabilities", "gl", "name", "amount")).containsExactly("2010 Savings deposits 57550000.00",
                "2020 Giro deposits 879300000.00", "2030 Term deposits 10000000.00", "2100 Interest payable 24932.00");
        assertThat(rows(answer, "/sections/0/equity", "gl", "amount")).containsExactly("3010 100575150000.00");
        assertThat(answer.text("/businessDate")).isEqualTo("2026-01-30");
        assertThat(answer.body().required("branch").isNull()).isTrue();
    }

    @Test
    void aBranchBalancesOnItsOwn() {
        Answer branch = get(BALANCE_SHEET, "branch", "003", "businessDate", "2026-01-29");
        assertThat(rows(branch, "/sections", "currency", "totalAssets", "totalLiabilities", "totalEquity", "difference"))
                .containsExactly("IDR 1500000000.00 856400000.00 643600000.00 0.00");
        assertThat(rows(get(BALANCE_SHEET, "businessDate", "2026-01-28"), "/sections", "currency")).isEmpty();
    }

    /** The close moves -24932 + 700 - 300 = -24532 to equity. It does not change the income statement of the period. */
    @Test
    void theYearEndCloseMovesTheResultButIsNoPartOfIt() {
        enterFeesAndExpenses();
        String[] figures = {"currency", "totalIncome", "totalExpense", "netResult"};
        Answer before = get(INCOME_STATEMENT);
        assertThat(rows(before, "/sections", figures)).containsExactly("IDR 700.00 25232.00 -24532.00");
        assertThat(rows(before, "/sections/0/income", "gl", "name", "amount")).containsExactly("4010 Fee income 700.00");
        assertThat(rows(before, "/sections/0/expense", "gl", "amount")).containsExactly("5020 24932.00", "5900 300.00");
        assertThat(List.of(before.text("/from"), before.text("/to"))).containsExactly("2026-01-01", "2026-01-30");

        closeTheYear();
        assertThat(get(INCOME_STATEMENT).body()).isEqualTo(before.body());
        Answer sheet = get(BALANCE_SHEET);
        assertThat(sheet.text("/sections/0/currentResult")).isEqualTo("0.00");
        assertThat(rows(sheet, "/sections/0/equity", "gl", "amount")).containsExactly("3010 100575150000.00", "3020 -24532.00");
        assertThat(sheet.text("/sections/0/difference")).isEqualTo("0.00");
    }

    @Test
    void theIncomeStatementCoversItsPeriodAndBranch() {
        enterFeesAndExpenses();
        assertThat(rows(get(INCOME_STATEMENT, "from", "2026-01-30"), "/sections", "netResult")).containsExactly("400.00");
        assertThat(rows(get(INCOME_STATEMENT, "to", "2026-01-29"), "/sections", "netResult")).containsExactly("-24932.00");
        assertThat(rows(get(INCOME_STATEMENT, "branch", "002"), "/sections", "netResult")).isEmpty();
    }

    @Test
    void aCurrencyThatMovedToNothingHasNoSection() {
        List<Map<String, String>> lines = Stream.of("2990 EUR", "4010 SGD").flatMap(position -> Stream.of("D", "C")
                .map(side -> Map.of("branch", "003", "gl", position.substring(0, 4), "currency", position.substring(5), "drCr", side,
                        "amount", "5"))).toList();
        assertPosted(bank.approve("FINANCE02", bank.execute("FINANCE01", Operation.GL_JOURNAL, Map.of("narrative", "Nothing", "lines", lines))));
        assertThat(rows(get(BALANCE_SHEET, "branch", "003"), "/sections", "currency")).containsExactly("IDR");
        assertThat(rows(get(INCOME_STATEMENT, "branch", "003"), "/sections", "currency")).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({
        "/api/v1/reports/balance-sheet, branch, 999, branch",
        "/api/v1/reports/income-statement, branch, 999, branch",
        "/api/v1/reports/income-statement, from, 2026-01-31, from",
        "/api/v1/reports/income-statement, to, yesterday, to"
    })
    void wrongParametersAreNamed(String path, String name, String value, String field) {
        assertThat(get(path, name, value).expectError(400, "VALIDATION_FAILED").text("/error/field")).isEqualTo(field);
    }

    @Test
    void onlyThoseWithTheFinancePermissionRead() {
        api.get("BRMGR01", BALANCE_SHEET).expect(200);
        api.get("HEADTLR01", BALANCE_SHEET).expectError(403, "FORBIDDEN");
        api.get(Bank.TELLER, INCOME_STATEMENT).expectError(403, "FORBIDDEN");
    }
}
