package io.nexus400.reference.recon;

import io.nexus400.core.money.Money;
import io.nexus400.reference.recon.ExceptionStore.NewException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/** Compares the ledger with everything that claims to explain it, stores the run and opens exceptions for differences. */
@Service
public class Reconciliation {

    public record Check(String code, BigDecimal difference) {
        public boolean passed() {
            return difference.signum() == 0;
        }

        public String result() {
            return Reconciliation.result(passed());
        }
    }

    public record Run(String reconId, String result, List<Check> checks) {
    }

    private final JdbcClient jdbc;
    private final ExceptionStore exceptions;

    Reconciliation(JdbcClient jdbc, ExceptionStore exceptions) {
        this.jdbc = jdbc;
        this.exceptions = exceptions;
    }

    /** Runs in the caller's transaction. */
    public Run run(LocalDate businessDate, String triggeredBy) {
        List<Check> checks = Arrays.stream(ReconCheck.values())
                .map(check -> new Check(check.name(), jdbc.sql(check.sql()).query(BigDecimal.class).single()))
                .toList();
        String result = result(checks.stream().allMatch(Check::passed));
        Run run = new Run(insertRun(businessDate, triggeredBy, result), result, checks);
        for (int index = 0; index < checks.size(); index++) {
            insertCheck(run.reconId(), index + 1, checks.get(index));
        }
        checks.stream().filter(check -> !check.passed()).forEach(check -> openException(run.reconId(), check, businessDate));
        return run;
    }

    private String insertRun(LocalDate businessDate, String triggeredBy, String result) {
        return jdbc.sql("insert into recon_run (business_date, triggered_by, overall_result) values (?, ?, ?) returning recon_id")
                .params(businessDate, triggeredBy, result)
                .query(String.class)
                .single();
    }

    private void insertCheck(String reconId, int number, Check check) {
        jdbc.sql("insert into recon_check (recon_id, check_no, check_code, check_result, difference) values (?, ?, ?, ?, ?)")
                .params(reconId, number, check.code(), check.result(), check.difference())
                .update();
    }

    private static String result(boolean passed) {
        return passed ? "PASS" : "FAIL";
    }

    private void openException(String reconId, Check check, LocalDate businessDate) {
        exceptions.open(new NewException(check.code(), businessDate, null, check.difference(), null, reconId,
                "Reconciliation differs by " + Money.text(check.difference()), check.code() + ":" + businessDate));
    }
}
