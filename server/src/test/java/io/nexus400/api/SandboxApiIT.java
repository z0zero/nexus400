package io.nexus400.api;

import static io.nexus400.support.Bank.TELLER;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@SandboxTest
@ExtendWith(OutputCaptureExtension.class)
class SandboxApiIT {

    private static final String ADMIN = "ADMIN01";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    @Test
    void aResetRestoresTheSeed() {
        bank.transfer("001400000001", "001400000002", "500000.00");
        Api.Answer reset = api.post(ADMIN, "/api/v1/sandbox/reset", request -> request.content("{\"seed\":\"core\"}")).expect(200);
        assertThat(reset.text("/businessDate")).isEqualTo("2026-01-30");
        assertThat(reset.text("/lastReference")).isEqualTo("NX40018");
        assertThat(bank.ledger("001400000001")).isEqualTo("12500000.00");
        api.post(ADMIN, "/api/v1/sandbox/reset", request -> request.content("{\"seed\":\"other\"}")).expectError(400, "VALIDATION_FAILED");
        api.post(TELLER, "/api/v1/sandbox/reset", request -> request.content("{\"seed\":\"core\"}")).expectError(403, "FORBIDDEN");
    }

    /** Both change how the bank behaves for everybody. */
    @Test
    void theLogShowsWhoResetOrBrokeTheBank(CapturedOutput output) {
        api.post(ADMIN, "/api/v1/sandbox/faults", request -> request.content("{\"point\":\"AFTER_DEBIT\",\"remaining\":2}")).expect(200);
        api.post(ADMIN, "/api/v1/sandbox/reset", request -> request.content("{\"seed\":\"core\"}")).expect(200);
        assertThat(output).contains("ADMIN01 set the fault point AFTER_DEBIT to 2", "ADMIN01 reset the sandbox");
    }

    @Test
    void theStateHoldsNewJournalsOnly() {
        assertThat(api.get(ADMIN, "/api/v1/sandbox/state").expect(200).body().required("journals")).isEmpty();
        bank.transfer("001400000001", "001400000002", "500000.00");
        Api.Answer state = api.get(ADMIN, "/api/v1/sandbox/state", request -> request.param("scenario", "manual")).expect(200);
        assertThat(state.text("/engine/provenance")).isEqualTo("REFERENCE");
        assertThat(state.text("/journals/0/label")).isEqualTo("J1");
    }

    @Test
    void anArmedFaultHitsTheNextPostingOnly() {
        Api.Answer armed = api.post(ADMIN, "/api/v1/sandbox/faults",
                request -> request.content("{\"point\":\"AFTER_DEBIT\",\"remaining\":1}")).expect(200);
        assertThat(armed.body().required("faults").toString()).contains("AFTER_DEBIT");
        api.command(TELLER, "transfer-internal", Bank.newKey(), Bank.transferPayload("001400000001", "001400000002", "1.00"))
                .expectError(500, "FAULT_INJECTED");
        api.command(TELLER, "transfer-internal", Bank.newKey(), Bank.transferPayload("001400000001", "001400000002", "1.00")).expect(200);
        api.post(ADMIN, "/api/v1/sandbox/faults", request -> request.content("{\"point\":\"NOWHERE\",\"remaining\":1}"))
                .expectError(400, "VALIDATION_FAILED");
    }
}
