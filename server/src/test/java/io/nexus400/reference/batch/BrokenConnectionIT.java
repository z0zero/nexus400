package io.nexus400.reference.batch;

import static io.nexus400.support.Bank.assertCompleted;
import static io.nexus400.support.Bank.assertRefused;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.awaitility.Awaitility.await;

import io.nexus400.core.catalog.BatchKind;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.sandbox.SandboxControl;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.support.Bank;
import io.nexus400.support.LostAnswers;
import io.nexus400.support.SandboxTest;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** A batch uses one connection for the run lock and others for its steps. Each of them can break while the server lives on. */
@SandboxTest
class BrokenConnectionIT {

    private static final String YEAR_END = "2026-12-31";
    private static final String NEXT_DAY = "2027-01-04";
    private static final int STEPS_OF_A_YEAR_END = 24;

    @Autowired
    private Bank bank;
    @Autowired
    private SandboxControl sandbox;
    @Autowired
    private BatchRunner runner;
    @Autowired
    private BatchRunStore runs;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private DataSource dataSource;

    @BeforeEach
    void startAtTheYearEnd() {
        sandbox.reset(new SeedOverrides(LocalDate.parse(YEAR_END), true));
    }

    private void closeTheYear() {
        List.of("EOD", "EOM", "EOY").forEach(kind -> assertCompleted(bank.batch(kind, YEAR_END)));
        assertCompleted(bank.batch("SOD", NEXT_DAY));
    }

    /** Balances, journals and what every step reports about itself. */
    private List<String> outcome() {
        return jdbc.sql("""
                        select concat_ws(' ', account_no, ledger_balance, accrued_interest, accrued_posted, status) from account
                        union all
                        select concat_ws(' ', txn_code, count(*)) from journal group by txn_code
                        union all
                        select concat_ws(' ', r.kind, s.step_name, s.status, s.attempt_count, s.item_count, s.journal_count)
                        from batch_step s join batch_run r on r.run_id = s.run_id
                        union all
                        select concat_ws(' ', business_date, state, previous_date) from business_day
                        order by 1
                        """).query(String.class).list();
    }

    @Test
    void aStepThatCommittedIsCompletedAlsoWhenNobodyHeardSo() throws SQLException {
        closeTheYear();
        List<String> undisturbed = outcome();

        startAtTheYearEnd();
        try (LostAnswers lost = LostAnswers.after(dataSource, "update on batch_step", "new.status = 'COMPLETED'")) {
            closeTheYear();
            await().until(lost::count, count -> count == STEPS_OF_A_YEAR_END);
        }
        assertThat(outcome()).isEqualTo(undisturbed);
        bank.assertReconciled();
    }

    /** The first runner does not notice that its lock is gone. The second one may take over, but they must not work side by side. */
    @Test
    void aRunnerThatLostTheRunLockCommitsNothingAfterItsSuccessorStarted() throws Exception {
        CompletableFuture<CommandResult> first;
        CompletableFuture<CommandResult> second;
        try (Connection obstacle = dataSource.getConnection(); Statement statement = obstacle.createStatement()) {
            obstacle.setAutoCommit(false);
            statement.execute("lock table gl_snapshot in share mode");
            first = CompletableFuture.supplyAsync(() -> bank.batch("EOD", YEAR_END));
            await().until(() -> waiting("relation") == 1);
            assertThat(jdbc.sql("""
                            select count(pg_terminate_backend(pid, 5000)) from pg_locks
                            where locktype = 'advisory' and objid = 400401 and granted
                            """).query(Integer.class).single()).isEqualTo(1);

            second = CompletableFuture.supplyAsync(() -> bank.batch("EOD", YEAR_END));
            await().until(() -> waiting("transactionid") == 1);
            obstacle.rollback();
        }
        assertCompleted(second.get(30, TimeUnit.SECONDS));
        assertRefused(first.get(30, TimeUnit.SECONDS), ErrorCode.OUTCOME_UNKNOWN);

        assertThat(jdbc.sql("select attempt_count from batch_run").query(Integer.class).single()).isEqualTo(2);
        assertThat(bank.count("audit_seal")).isEqualTo(1);
        assertCompleted(bank.batch("EOM", YEAR_END));
        bank.assertReconciled();
    }

    @Test
    void nothingIsCommittedOnceAnotherServerHasStartedTheRunAgain() {
        AtomicInteger executions = new AtomicInteger();
        BatchStep overtaken = new BatchStep() {
            @Override
            public StepName name() {
                return StepName.EXPIRE_APPROVALS;
            }

            @Override
            public List<Part> parts(BatchContext context) {
                runs.start(context.kind(), context.businessDate(), Bank.OPERATOR);
                return List.of(Part.WHOLE_BANK);
            }

            @Override
            public Tally run(BatchContext context, Part part) {
                return new Tally(executions.incrementAndGet(), 0);
            }
        };
        BatchOrder order = new BatchOrder(BatchKind.EOD, LocalDate.parse(YEAR_END), Bank.OPERATOR, "test");

        assertThatExceptionOfType(NxException.class).isThrownBy(() -> runner.run(order, List.of(overtaken), null))
                .satisfies(refusal -> assertThat(refusal.code()).isEqualTo(ErrorCode.BATCH_SEQUENCE));

        assertThat(executions).hasValue(0);
        assertThat(jdbc.sql("""
                        select r.status || ' ' || r.attempt_count || ' ' || s.status || ' ' || s.item_count
                        from batch_run r join batch_step s on s.run_id = r.run_id where s.step_name = 'EXPIRE_APPROVALS'
                        """).query(String.class).single()).isEqualTo("RUNNING 2 RUNNING 0");
    }

    private long waiting(String lockType) {
        return jdbc.sql("select count(*) from pg_locks where locktype = ? and not granted").param(lockType).query(Long.class).single();
    }
}
