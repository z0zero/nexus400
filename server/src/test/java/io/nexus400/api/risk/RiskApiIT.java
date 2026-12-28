package io.nexus400.api.risk;

import static io.nexus400.support.Bank.TELLER;
import static io.nexus400.support.Bank.assertCompleted;
import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.command.Operation;
import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.Items;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

@SandboxTest
class RiskApiIT {

    private static final String FLAGS = "/api/v1/risk/flags";
    private static final String JOURNAL = "/api/v1/journals/{reference}";

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;

    @BeforeEach
    void reset() {
        bank.reset();
    }

    /** The customer is of high risk and the amount exactly the threshold. */
    private String raisedFlag() {
        return bank.execute("HEADTLR31", Operation.TRANSFER_INTERNAL, Bank.transferPayload("003410000001", "003400000001", "100000000.00"))
                .result().required("riskFlags").get(0).stringValue();
    }

    private List<String> withStatus(String status) {
        return Items.of(api.get("BACKOFC01", FLAGS, request -> request.param("status", status)).expect(200), "flagId");
    }

    @Test
    void flagsAreListedNewestFirstAndByStatus() {
        String cleared = raisedFlag();
        String open = raisedFlag();
        assertCompleted(bank.execute("BACKOFC01", Operation.RISK_DISPOSITION,
                Map.of("flagId", cleared, "disposition", "CLEARED", "note", "Known supplier")));

        Api.Answer all = api.get("AUDITOR01", FLAGS).expect(200);
        assertThat(Items.of(all, "flagId")).containsExactly(open, cleared);
        assertThat(Items.of(all, "rule")).containsOnly("R05_HIGH_RISK_CIF");
        assertThat(all.text("/items/0/cifNo")).isEqualTo("0030000001");
        assertThat(all.text("/items/1/disposedBy")).isEqualTo("BACKOFC01");
        assertThat(all.text("/items/1/dispositionNote")).isEqualTo("Known supplier");
        assertThat(withStatus("OPEN")).containsExactly(open);
        assertThat(withStatus("CLEARED")).containsExactly(cleared);
        assertThat(withStatus("ESCALATED")).isEmpty();
    }

    /** Whoever talks to the customer must not be able to say why a posting was flagged. */
    @Test
    void aJournalNamesTheReasonOfItsFlagsOnlyToThoseWhoMayReadThem() {
        String flag = raisedFlag();
        String reference = Items.of(api.get("AUDITOR01", FLAGS).expect(200), "reference").getFirst();

        Api.Answer audited = api.get("AUDITOR01", JOURNAL, reference).expect(200);
        assertThat(audited.text("/riskFlags/0/flagId")).isEqualTo(flag);
        assertThat(flagged(audited).required("detail").stringValue()).isEqualTo("R05_HIGH_RISK_CIF");

        Api.Answer atTheCounter = api.get(TELLER, JOURNAL, reference).expect(200);
        assertThat(atTheCounter.body().required("riskFlags").isNull()).isTrue();
        assertThat(flagged(atTheCounter).required("reference").stringValue()).isEqualTo(flag);
        assertThat(flagged(atTheCounter).required("detail").isNull()).isTrue();
        assertThat(atTheCounter.body().toString()).doesNotContain("R05");
    }

    private static JsonNode flagged(Api.Answer journal) {
        return journal.body().required("events").valueStream()
                .filter(event -> "RISK_FLAGGED".equals(event.required("type").stringValue())).findFirst().orElseThrow();
    }

    @Test
    void flagsAreNotForTheCounter() {
        api.get(TELLER, FLAGS).expectError(403, "FORBIDDEN");
        assertThat(api.get("BACKOFC01", FLAGS, request -> request.param("status", "open")).expectError(400, "VALIDATION_FAILED")
                .text("/error/field")).isEqualTo("status");
    }
}
