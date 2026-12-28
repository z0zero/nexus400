package io.nexus400.api;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepDriver;
import io.nexus400.reference.batch.StepName;
import io.nexus400.support.Api;
import io.nexus400.support.Api.Answer;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.time.LocalDate;
import java.util.List;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import tools.jackson.databind.JsonNode;

/** Figures follow from the seeded journals: openings on 2026-01-29, a till and six transfers on 2026-01-30. */
@SandboxTest
@Import(StepDriver.class)
class GlApiIT {

    private static final String ACCOUNTS = "/api/v1/gl/accounts";
    private static final String TRIAL_BALANCE = "/api/v1/gl/trial-balance";
    private static final String LEDGER = "/api/v1/gl/ledger/{gl}";
    private static final String SNAPSHOTS = "/api/v1/gl/snapshots";
    private static final String FINANCE = "FINANCE01";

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

    private Answer get(String path, String query, Object... variables) {
        return api.get(FINANCE, path, request -> {
            for (String parameter : query.split("&")) {
                String[] pair = parameter.split("=", 2);
                request.param(pair[0], pair[1]);
            }
            return request;
        }, variables);
    }

    private static List<String> values(JsonNode items, String... fields) {
        return StreamSupport.stream(items.spliterator(), false)
                .map(item -> String.join(" ", List.of(fields).stream().map(field -> item.required(field).asString()).toList())).toList();
    }

    private static List<String> rows(Answer trialBalance, String currency, String gl) {
        return values(trialBalance.body().required("rows"), "currency", "gl", "class", "opening", "debitTotal", "creditTotal", "closingDebit",
                "closingCredit").stream().filter(row -> row.startsWith(currency + " " + gl)).toList();
    }

    @Test
    void theChartOfAccountsIsPagedByCode() {
        Answer all = get(ACCOUNTS, "size=200").expect(200);
        assertThat(all.body().required("total").asInt()).isEqualTo(32);
        assertThat(values(all.body().required("items"), "code")).hasSize(32).isSorted();
        assertThat(values(all.body().required("items"), "code", "class", "normalBalance", "centralised", "manual", "control"))
                .contains("1010 ASSET D false true false", "1130 ASSET D true true false", "2010 LIABILITY C false false true",
                        "3020 EQUITY C false false false", "4010 INCOME C false true false", "5900 EXPENSE D false true false");
        Answer second = get(ACCOUNTS, "page=1&size=30").expect(200);
        assertThat(values(second.body().required("items"), "code", "name")).containsExactly("5030 Cash shortage expense", "5900 Operating expense");
        assertThat(get(ACCOUNTS, "page=2&size=30").expect(200).body().required("items")).isEmpty();
    }

    @Test
    void theTrialBalanceShowsTheMovementOfOneDate() {
        Answer answer = get(TRIAL_BALANCE, "businessDate=2026-01-30").expect(200);
        assertThat(answer.text("/businessDate")).isEqualTo("2026-01-30");
        assertThat(answer.body().required("branch").isNull()).isTrue();
        assertThat(answer.body().required("balanced").booleanValue()).isTrue();
        assertThat(rows(answer, "IDR", "1010"))
                .containsExactly("IDR 1010 ASSET 8510000000.00 0.00 100000000.00 8410000000.00 0.00");
        assertThat(rows(answer, "IDR", "1020")).containsExactly("IDR 1020 ASSET 0.00 100000000.00 0.00 100000000.00 0.00");
        assertThat(rows(answer, "IDR", "2010"))
                .containsExactly("IDR 2010 LIABILITY -57700000.00 4900000.00 4750000.00 0.00 57550000.00");
        assertThat(values(answer.body().required("rows"), "currency", "gl")).isSorted();
        assertThat(values(answer.body().required("totals"), "currency", "debitTotal", "creditTotal", "difference")).containsExactly(
                "EUR 0.00 0.00 0.00", "IDR 105200000.00 105200000.00 0.00", "SGD 0.00 0.00 0.00", "USD 0.00 0.00 0.00");
        assertThat(answer.text("/totals/1/closingDebit")).isEqualTo("101522024932.00");
        assertThat(answer.text("/totals/1/closingCredit")).isEqualTo("101522024932.00");
    }

    @Test
    void theTrialBalanceOfABranchAndOfAnEarlierDate() {
        Answer branch = get(TRIAL_BALANCE, "branch=001").expect(200);
        assertThat(branch.text("/branch")).isEqualTo("001");
        assertThat(branch.text("/businessDate")).as("the current one").isEqualTo("2026-01-30");
        assertThat(rows(branch, "IDR", "1010")).containsExactly("IDR 1010 ASSET 2010000000.00 0.00 100000000.00 1910000000.00 0.00");

        Answer first = get(TRIAL_BALANCE, "businessDate=2026-01-29&branch=002").expect(200);
        assertThat(rows(first, "IDR", "1010")).containsExactly("IDR 1010 ASSET 0.00 5000000000.00 0.00 5000000000.00 0.00");
        Answer before = get(TRIAL_BALANCE, "businessDate=2026-01-28").expect(200);
        assertThat(before.body().required("rows")).isEmpty();
        assertThat(before.body().required("balanced").booleanValue()).isTrue();
    }

    @Test
    void theLedgerRunsItsBalanceAcrossPages() {
        Answer answer = get(LEDGER, "branch=001&page=1&size=4", "2010").expect(200);
        assertThat(values(answer.body().required("items"), "reference", "lineNo", "drCr", "amount", "balance", "accountNo")).containsExactly(
                "NX40015 2 C 300000.00 -32350000.00 001400000001",
                "NX40016 1 D 450000.00 -31900000.00 001400000003",
                "NX40017 1 D 1000000.00 -30900000.00 001400000002",
                "NX40017 2 C 1000000.00 -31900000.00 001400000003");
        assertThat(List.of(answer.text("/gl"), answer.text("/name"), answer.text("/class"), answer.text("/branch"), answer.text("/currency"),
                answer.text("/from"), answer.text("/to"))).containsExactly("2010", "Savings deposits", "LIABILITY", "001", "IDR", "2026-01-30",
                "2026-01-30");
        assertThat(answer.text("/opening")).isEqualTo("-32050000.00");
        assertThat(answer.text("/closing")).isEqualTo("-31900000.00");
        assertThat(List.of(answer.text("/totals/debitAmount"), answer.text("/totals/debitCount"), answer.text("/totals/creditAmount"),
                answer.text("/totals/creditCount"))).containsExactly("4900000.00", "5", "4750000.00", "5");
        assertThat(answer.body().required("total").asInt()).isEqualTo(10);
        assertThat(answer.text("/items/0/postedAt")).startsWith("2026-01-30T").endsWith("+07:00");
    }

    @Test
    void theLedgerOfARangeOfDates() {
        Answer range = get(LEDGER, "from=2026-01-29&to=2026-01-30&currency=USD", "1010").expect(200);
        assertThat(range.text("/opening")).isEqualTo("0.00");
        assertThat(values(range.body().required("items"), "businessDate", "branch", "txnCode", "amount", "balance"))
                .containsExactly("2026-01-29 001 OPN 1000.00 1000.00", "2026-01-29 002 OPN 5000.00 6000.00");
        Answer quiet = get(LEDGER, "currency=EUR", "1010").expect(200);
        assertThat(quiet.body().required("items")).isEmpty();
        assertThat(quiet.text("/opening")).isEqualTo("300.00");
        assertThat(quiet.text("/closing")).isEqualTo("300.00");
        Answer last = get(LEDGER, "from=2026-01-30", "1020").expect(200);
        assertThat(last.text("/to")).isEqualTo("2026-01-30");
        assertThat(last.text("/items/0/narrative")).isNotBlank();
    }

    @Test
    void snapshotsAreListedNewestFirstAndOpenToTheOperator() {
        driver.run(snapshotStep(), LocalDate.of(2026, 1, 29));
        driver.run(snapshotStep(), LocalDate.of(2026, 1, 30));
        Answer answer = api.get(Bank.OPERATOR, SNAPSHOTS, request -> request.param("gl", "1010").param("branch", "001")).expect(200);
        assertThat(values(answer.body().required("items"), "businessDate", "kind", "currency", "closingBalance")).containsExactly(
                "2026-01-30 EOD EUR 300.00", "2026-01-30 EOD IDR 1910000000.00", "2026-01-30 EOD SGD 500.00", "2026-01-30 EOD USD 1000.00",
                "2026-01-29 EOD EUR 300.00", "2026-01-29 EOD IDR 1910000000.00", "2026-01-29 EOD SGD 500.00", "2026-01-29 EOD USD 1000.00");
        Answer filtered = get(SNAPSHOTS, "businessDate=2026-01-29&kind=EOD&currency=USD&gl=2010").expect(200);
        assertThat(values(filtered.body().required("items"), "branch", "closingBalance")).containsExactly("001 -1000.00", "002 -5000.00");
        assertThat(get(SNAPSHOTS, "kind=EOM").expect(200).body().required("total").asInt()).isZero();
        api.get(Bank.OPERATOR, TRIAL_BALANCE).expectError(403, "FORBIDDEN");
        api.get(Bank.TELLER, SNAPSHOTS).expectError(403, "FORBIDDEN");
    }

    private BatchStep snapshotStep() {
        return steps.stream().filter(step -> step.name() == StepName.GL_SNAPSHOT).findFirst().orElseThrow();
    }

    @ParameterizedTest
    @CsvSource({
        "/api/v1/gl/accounts, size=201, size",
        "/api/v1/gl/trial-balance, branch=999, branch",
        "/api/v1/gl/trial-balance, businessDate=30-01-2026, businessDate",
        "/api/v1/gl/snapshots, gl=9999, gl",
        "/api/v1/gl/snapshots, currency=JPY, currency",
        "/api/v1/gl/snapshots, branch=1, branch",
        "/api/v1/gl/snapshots, kind=EOW, kind"
    })
    void unknownCodesAndMalformedValuesNameTheirParameter(String path, String query, String field) {
        assertThat(get(path, query).expectError(400, "VALIDATION_FAILED").text("/error/field")).isEqualTo(field);
    }

    @ParameterizedTest
    @CsvSource({"branch=999, branch", "currency=JPY, currency", "from=2026-01-31, from", "from=2026-01-30&to=2026-01-29, from"})
    void aLedgerNeedsKnownCodesAndAForwardRange(String query, String field) {
        assertThat(get(LEDGER, query, "1010").expectError(400, "VALIDATION_FAILED").text("/error/field")).isEqualTo(field);
    }

    @Test
    void anAccountOutsideTheChartIsNotFound() {
        api.get(FINANCE, LEDGER, "9999").expectError(404, "NOT_FOUND");
    }
}
