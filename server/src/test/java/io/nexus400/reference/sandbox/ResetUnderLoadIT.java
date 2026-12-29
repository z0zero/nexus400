package io.nexus400.reference.sandbox;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.transferPayload;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Channel;
import io.nexus400.core.command.CommandResult;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.sandbox.SeedOverrides;
import io.nexus400.sandbox.SeedPosition;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import io.nexus400.support.Rival;
import io.nexus400.support.SandboxTest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.databind.JsonNode;

/** Anybody who tries the sandbox may reset it at any moment, whatever others do in it. */
@SandboxTest
@ExtendWith(OutputCaptureExtension.class)
class ResetUnderLoadIT {

    private static final int RESETS = 12;
    private static final String DAY = "2026-01-30";
    private static final String DINA = "001400000001";
    private static final String RAKA = "001400000002";

    /** The command came at a bad moment. Any other error would be a fault of the reset. */
    private static final List<ErrorCode> EXPECTED = List.of(ErrorCode.BATCH_SEQUENCE, ErrorCode.BATCH_ALREADY_COMPLETED,
            ErrorCode.BUSINESS_DAY_CLOSED, ErrorCode.TILLS_STILL_OPEN, ErrorCode.TILL_NOT_OPEN);

    @Autowired
    private Bank bank;
    @Autowired
    private Api api;
    @Autowired
    private ReferenceSandbox sandbox;
    @Autowired
    private Database database;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    /** A batch commits after every step. A reset between two of them would take the bank away from under the next one. */
    @Test
    void aResetWaitsForTheEndOfABatch() throws Exception {
        bank.closeSeededTill();
        List<Object> outcomes = Rival.overtakes(database.administrator(),
                List.of(() -> bank.batch("EOD", DAY), () -> sandbox.reset(SeedOverrides.NONE)),
                "lock table loan_instalment in access exclusive mode");

        Bank.assertCompleted((CommandResult) outcomes.getFirst());
        assertThat((SeedPosition) outcomes.getLast()).extracting(SeedPosition::dayState).isEqualTo("OPEN");
        assertThat(bank.count("batch_run")).isZero();
        bank.assertReconciled();
    }

    @Test
    void everyResetSucceedsBesideCommandsBatchesAndQueries(CapturedOutput output) throws Exception {
        AtomicBoolean over = new AtomicBoolean();
        List<Future<List<String>>> workers = new ArrayList<>();
        try (ExecutorService pool = Executors.newCachedThreadPool()) {
            for (int worker = 0; worker < 3; worker++) {
                workers.add(pool.submit(() -> repeat(over, () -> problemOf(bank.transfer(DINA, RAKA, "100.00")))));
                workers.add(pool.submit(() -> repeat(over, () -> problemOf(bank.executeOn(Channel.WEB, Operation.EXTERNAL_TRANSFER,
                        Bank.newKey(), Map.of("rail", "BIFAST", "fromAccountNo", RAKA, "toBank", "BANK-B", "toAccountNo", "7700001",
                                "beneficiaryName", "Synthetic Person", "amount", "100.00"))))));
                workers.add(pool.submit(() -> repeat(over, this::problemOfQueries)));
            }
            workers.add(pool.submit(() -> repeat(over, () -> {
                bank.execute(TELLER, Operation.TILL_CLOSE, Map.of("countedAmount", "100000000.00"));
                return problemOf(bank.batch("EOD", DAY));
            })));
            try {
                for (int count = 0; count < RESETS; count++) {
                    Thread.sleep(Duration.ofMillis(120));
                    assertThat(sandbox.reset(SeedOverrides.NONE).dayState()).as("reset %s", count).isEqualTo("OPEN");
                }
            } finally {
                over.set(true);
            }
        }
        for (Future<List<String>> worker : workers) {
            assertThat(worker.get()).isEmpty();
        }
        assertThat(output).as("nothing waits in a circle").doesNotContain("lost a database conflict");
        bank.reset();
        bank.assertReconciled();
    }

    private interface Work {
        String problem();
    }

    private static List<String> repeat(AtomicBoolean over, Work work) {
        List<String> problems = new ArrayList<>();
        while (!over.get() && problems.size() < 5) {
            String problem = work.problem();
            if (problem != null) {
                problems.add(problem);
            }
        }
        return problems;
    }

    private static String problemOf(CommandResult result) {
        return result.error() == null || EXPECTED.contains(result.error().code()) ? null : result.toString();
    }

    /** In every moment there is a bank with the accounts and journals of the seed, and one of its accounts. */
    private String problemOfQueries() {
        for (String path : List.of("/api/v1/accounts", "/api/v1/journals", "/api/v1/accounts/{accountNo}", "/api/v1/system/business-day")) {
            Api.Answer answer = path.contains("{") ? api.get("AUDITOR01", path, DINA) : api.get("AUDITOR01", path);
            JsonNode total = answer.body().path("total");
            if (answer.status() != 200 || total.isNumber() && total.intValue() == 0) {
                return path + " " + answer.status() + " " + answer.body();
            }
        }
        return null;
    }
}
