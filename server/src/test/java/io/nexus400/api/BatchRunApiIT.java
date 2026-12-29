package io.nexus400.api;

import static io.nexus400.support.Bank.OPERATOR;
import static io.nexus400.support.Bank.TELLER;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Api.Answer;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

@SandboxTest
class BatchRunApiIT {

    private static final String RUNS = "/api/v1/batch/runs";
    private static final String RUN = "/api/v1/batch/runs/{runId}";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
        bank.closeSeededTill();
    }

    @Test
    void runsAreListedNewestFirst() {
        assertThat(api.get(OPERATOR, RUNS).expect(200).body().required("items")).isEmpty();
        bank.batch("EOD", "2026-01-30");
        bank.batch("EOM", "2026-01-30");
        Answer answer = api.get(OPERATOR, RUNS).expect(200);
        assertThat(Items.rows(answer.body().required("items"), "kind", "businessDate", "status", "startedBy", "attemptCount"))
                .containsExactly("EOM 2026-01-30 COMPLETED OPER01 1", "EOD 2026-01-30 COMPLETED OPER01 1");
        assertThat(answer.body().at("/items/0/durationMs").asLong()).isPositive();
        assertThat(answer.body().at("/items/0/errorDetail").isNull()).isTrue();
        assertThat(Items.rows(api.get("AUDITOR01", RUNS, request -> request.param("page", "1").param("size", "1")).expect(200).body()
                .required("items"), "kind")).containsExactly("EOD");
    }

    @Test
    void aStoppedRunShowsWhereItStands() {
        bank.batchFailingAt("DORMANCY", "EOD", "2026-01-30");
        Answer list = api.get(OPERATOR, RUNS).expect(200);
        String runId = list.text("/items/0/runId");
        Answer run = api.get(OPERATOR, RUN, runId).expect(200);
        assertThat(run.text("/status")).isEqualTo("FAILED");
        assertThat(run.text("/errorDetail")).contains("DORMANCY");
        assertThat(run.body().required("durationMs").isNull()).isTrue();
        assertThat(Items.rows(run.body().required("steps"), "stepNo", "step", "status")).containsExactly("1 PRECHECK COMPLETED",
                "2 EXPIRE_APPROVALS COMPLETED", "3 LOAN_AUTODEBIT COMPLETED", "4 SAVINGS_ACCRUAL COMPLETED", "5 TD_ACCRUAL COMPLETED",
                "6 DORMANCY FAILED", "7 RECONCILE PENDING", "8 GL_SNAPSHOT PENDING", "9 AUDIT_SEAL PENDING", "10 CLOSE_DAY PENDING");
        assertThat(Items.rows(run.body().required("steps"), "itemCount", "journalCount", "attemptCount").get(3)).isEqualTo("15 7 1");
        assertThat(run.body().at("/steps/6/startedAt").isNull()).isTrue();
        assertThat(run.body().at("/steps/3/durationMs").asLong()).isNotNegative();
    }

    @Test
    void anUnknownRunIsNotFoundAndOthersMayNotLook() {
        api.get(OPERATOR, RUN, "BR999999").expectError(404, "NOT_FOUND");
        api.get(TELLER, RUNS).expectError(403, "FORBIDDEN");
        api.get(TELLER, RUN, "BR1").expectError(403, "FORBIDDEN");
    }
}
